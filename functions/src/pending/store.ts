/**
 * Document store used by the pending queue. Firestore (hosted) and the local
 * SQLite document database both satisfy `DbLike`, so the same queue runs on either.
 */

export interface DocSnap {
  exists: boolean;
  id: string;
  data(): Record<string, unknown> | undefined;
}

export interface DocRefLike {
  get(): Promise<DocSnap>;
  set(data: Record<string, unknown>): Promise<unknown> | unknown;
  update(data: Record<string, unknown>): Promise<unknown> | unknown;
}

export interface QueryLike {
  get(): Promise<{ docs: DocSnap[] }>;
}

export interface CollectionLike extends QueryLike {
  where(field: string, op: "==" | "array-contains", value: string): QueryLike;
}

export interface TxLike {
  get(ref: DocRefLike): Promise<DocSnap>;
  set(ref: DocRefLike, data: Record<string, unknown>): unknown;
  update(ref: DocRefLike, data: Record<string, unknown>): unknown;
}

export interface DbLike {
  doc(path: string): DocRefLike;
  collection(path: string): CollectionLike;
  runTransaction<T>(fn: (tx: TxLike) => Promise<T>): Promise<T>;
}

export interface DocReader {
  getDoc(path: string): Promise<Record<string, unknown> | null>;
  setDoc(path: string, data: Record<string, unknown>): Promise<void>;
  updateDoc(path: string, data: Record<string, unknown>): Promise<void>;
}

export interface PendingStore extends DocReader {
  listDocs(collectionPath: string): Promise<{ id: string; data: Record<string, unknown> }[]>;
  listRooms(ownerUid: string): Promise<{ id: string; data: Record<string, unknown> }[]>;
  transaction<T>(fn: (tx: DocReader) => Promise<T>): Promise<T>;
}

const clone = <T>(value: T): T => structuredClone(value);

function existsOf(snap: { exists: boolean | (() => boolean) }): boolean {
  return typeof snap.exists === "function" ? snap.exists() : snap.exists;
}

function dataOf(snap: DocSnap): Record<string, unknown> | null {
  if (!existsOf(snap)) return null;
  const data = snap.data();
  return data ? clone(data) : null;
}

export function memoryStore(): PendingStore & { paths(): string[] } {
  const docs = new Map<string, Record<string, unknown>>();
  let queue: Promise<unknown> = Promise.resolve();

  const api: PendingStore = {
    async getDoc(path) {
      const found = docs.get(path);
      return found ? clone(found) : null;
    },
    async setDoc(path, data) {
      docs.set(path, clone(data));
    },
    async updateDoc(path, data) {
      const current = docs.get(path);
      if (!current) throw new Error(`Missing document: ${path}`);
      docs.set(path, { ...clone(current), ...clone(data) });
    },
    async listDocs(collectionPath) {
      const prefix = `${collectionPath}/`;
      const out: { id: string; data: Record<string, unknown> }[] = [];
      for (const [path, data] of docs) {
        if (!path.startsWith(prefix)) continue;
        const id = path.slice(prefix.length);
        if (!id || id.includes("/")) continue;
        out.push({ id, data: clone(data) });
      }
      return out;
    },
    async listRooms(uid) {
      const rooms = await api.listDocs("rooms");
      return rooms.filter((room) => {
        if (room.data.ownerUid === uid) return true;
        const members = Array.isArray(room.data.memberUids) ? room.data.memberUids : [];
        return members.includes(uid);
      });
    },
    transaction(fn) {
      const run = queue.then(async () => {
        const buffer = new Map<string, Record<string, unknown>>();
        const tx: DocReader = {
          async getDoc(path) {
            // Firestore refuses this, so the store used by the tests refuses it too.
            if (buffer.size > 0) throw new Error("Firestore transactions require all reads to be executed before all writes.");
            return api.getDoc(path);
          },
          async setDoc(path, data) {
            buffer.set(path, clone(data));
          },
          async updateDoc(path, data) {
            const current = buffer.get(path) ?? (await api.getDoc(path));
            if (!current) throw new Error(`Missing document: ${path}`);
            buffer.set(path, { ...current, ...clone(data) });
          },
        };
        const result = await fn(tx);
        for (const [path, data] of buffer) docs.set(path, data);
        return result;
      });
      queue = run.then(() => undefined, () => undefined);
      return run;
    },
  };

  return Object.assign(api, { paths: () => [...docs.keys()] });
}

/** Adapts the Firestore admin client or the local SQLite `DocDb`. */
export function docStore(db: DbLike): PendingStore {
  return {
    async getDoc(path) {
      return dataOf(await db.doc(path).get());
    },
    async setDoc(path, data) {
      await db.doc(path).set(data);
    },
    async updateDoc(path, data) {
      await db.doc(path).update(data);
    },
    async listDocs(collectionPath) {
      const snap = await db.collection(collectionPath).get();
      return snap.docs.flatMap((doc) => {
        const data = dataOf(doc);
        return data ? [{ id: doc.id, data }] : [];
      });
    },
    async listRooms(uid) {
      const owned = await db.collection("rooms").where("ownerUid", "==", uid).get();
      const shared = await db.collection("rooms").where("memberUids", "array-contains", uid).get();
      const byId = new Map<string, Record<string, unknown>>();
      for (const doc of [...owned.docs, ...shared.docs]) {
        const data = dataOf(doc);
        if (data) byId.set(doc.id, data);
      }
      return [...byId.entries()].map(([id, data]) => ({ id, data }));
    },
    transaction(fn) {
      return db.runTransaction(async (tx) => {
        const reader: DocReader = {
          async getDoc(path) {
            return dataOf(await tx.get(db.doc(path)));
          },
          async setDoc(path, data) {
            tx.set(db.doc(path), data);
          },
          async updateDoc(path, data) {
            tx.update(db.doc(path), data);
          },
        };
        return fn(reader);
      });
    },
  };
}
