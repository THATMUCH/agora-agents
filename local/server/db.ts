import { randomBytes } from "node:crypto";
import { chmodSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { initSearchIndex, searchRooms, syncSearchForWrite } from "./searchIndex.js";
import type { SearchFilters, SearchResult } from "../../functions/src/roomSearch.js";

/**
 * Base de documents locale (un fichier SQLite) qui offre le petit sous-ensemble de l'API Firestore utilisé par le salon :
 * documents et sous-collections, where « == », orderBy, limit, set (fusion), update (chemins pointés), batch,
 * transactions, et un signal « document créé » / « collection modifiée ». Le code de `functions/` tourne dessus tel quel.
 *
 * Message documents are opaque JSON: optional `threadId` (reply-thread root id) needs no schema change here.
 */

export type Data = Record<string, unknown>;
export type Op =
  | { type: "set"; path: string; data: Data; merge?: boolean }
  | { type: "update"; path: string; data: Data }
  | { type: "delete"; path: string };
export interface QuerySpec {
  where?: [string, unknown][];
  /** Firestore-style `array-contains` filters, applied after equality clauses. */
  arrayContains?: [string, unknown][];
  orderBy?: [string, "asc" | "desc"];
  limit?: number;
}

const FIELD = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_-]*)*$/;

export const newId = () => randomBytes(15).toString("base64url").replace(/[-_]/g, "a").slice(0, 20);

/** `kind` : "doc" (nombre pair de segments) ou "col" (impair). Refuse les chemins vides ou bancals. */
export function checkPath(path: string, kind: "doc" | "col"): string {
  const parts = path.split("/");
  if (parts.some((p) => !p || p === "." || p === "..") || (parts.length % 2 === 0) !== (kind === "doc")) throw new Error(`Chemin invalide : « ${path} »`);
  return path;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
const idOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const isMap = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);

/** Copie « sérialisable » : comme Firestore, les champs `undefined` disparaissent. */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function deepMerge(base: Data, patch: Data): Data {
  const out: Data = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isMap(v) && isMap(out[k]) ? deepMerge(out[k] as Data, v) : v;
  return out;
}

/**
 * Dotted updates (e.g. `turn.state`, `turn.queuedHuman`, `turn.steers`, `busyInputDefault`)
 * change one field on a nested map — same as Firestore. Room busy-input fields from issue #129
 * need no special schema: they are JSON on the room document.
 */
function applyUpdate(base: Data, patch: Data): Data {
  const out = plain(base);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const parts = key.split(".");
    if (parts.some((p) => !p || p === "__proto__" || p === "constructor" || p === "prototype")) throw new Error(`Champ invalide : « ${key} »`);
    let at = out;
    for (const p of parts.slice(0, -1)) {
      if (!isMap(at[p])) at[p] = {};
      at = at[p] as Data;
    }
    at[parts[parts.length - 1]] = plain(value);
  }
  return out;
}

export class DocSnapshot {
  constructor(
    readonly ref: DocRef,
    private raw: Data | null,
  ) {}
  get id() {
    return this.ref.id;
  }
  get exists() {
    return this.raw !== null;
  }
  data(): Data | undefined {
    return this.raw === null ? undefined : plain(this.raw);
  }
}

export class QuerySnapshot {
  constructor(readonly docs: DocSnapshot[]) {}
  get empty() {
    return this.docs.length === 0;
  }
}

export class Query {
  constructor(
    protected db: DocDb,
    readonly path: string,
    readonly spec: QuerySpec = {},
  ) {}
  where(field: string, op: string, value: unknown): Query {
    if (op === "array-contains") {
      return new Query(this.db, this.path, { ...this.spec, arrayContains: [...(this.spec.arrayContains ?? []), [field, value]] });
    }
    if (op !== "==") throw new Error(`Opérateur non pris en charge : ${op}`);
    return new Query(this.db, this.path, { ...this.spec, where: [...(this.spec.where ?? []), [field, value]] });
  }
  orderBy(field: string, dir: "asc" | "desc" = "asc"): Query {
    return new Query(this.db, this.path, { ...this.spec, orderBy: [field, dir] });
  }
  limit(n: number): Query {
    return new Query(this.db, this.path, { ...this.spec, limit: n });
  }
  async get(): Promise<QuerySnapshot> {
    return this.db.runQuery(this.path, this.spec);
  }
}

export class CollectionRef extends Query {
  doc(id: string = newId()): DocRef {
    return new DocRef(this.db, `${this.path}/${id}`);
  }
  async add(data: Data): Promise<DocRef> {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

export class DocRef {
  constructor(
    private db: DocDb,
    readonly path: string,
  ) {
    checkPath(path, "doc");
  }
  get id() {
    return idOf(this.path);
  }
  collection(name: string): CollectionRef {
    return this.db.collection(`${this.path}/${name}`);
  }
  async get(): Promise<DocSnapshot> {
    return new DocSnapshot(this, this.db.read(this.path));
  }
  async set(data: Data, options?: { merge?: boolean }): Promise<void> {
    await this.db.write([{ type: "set", path: this.path, data, merge: options?.merge }]);
  }
  async update(data: Data): Promise<void> {
    await this.db.write([{ type: "update", path: this.path, data }]);
  }
  async delete(): Promise<void> {
    await this.db.write([{ type: "delete", path: this.path }]);
  }
}

/** Écritures groupées : utilisées par `batch()` et par les transactions. */
export class Writes {
  readonly ops: Op[] = [];
  set(ref: DocRef, data: Data, options?: { merge?: boolean }) {
    this.ops.push({ type: "set", path: ref.path, data: plain(data), merge: options?.merge });
    return this;
  }
  update(ref: DocRef, data: Data) {
    this.ops.push({ type: "update", path: ref.path, data });
    return this;
  }
  delete(ref: DocRef) {
    this.ops.push({ type: "delete", path: ref.path });
    return this;
  }
}

export class Transaction extends Writes {
  async get(ref: DocRef): Promise<DocSnapshot> {
    return ref.get();
  }
}

type CreatedListener = (path: string, data: Data) => void;
type ChangedListener = (collections: string[]) => void;

export class DocDb {
  private sql: DatabaseSync;
  private queue: Promise<unknown> = Promise.resolve();
  private created = new Set<CreatedListener>();
  private changed = new Set<ChangedListener>();

  constructor(file: string) {
    this.sql = new DatabaseSync(file);
    // Le fichier contient les conversations : lisible par son seul propriétaire.
    if (file !== ":memory:") chmodSync(file, 0o600);
    this.sql.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    this.sql.exec("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS docs_parent ON docs(parent);");
    // Full-text index for cross-room search (issue #133); rebuilt on first open when empty.
    initSearchIndex(this.sql);
  }

  /**
   * Search messages, decisions and memory in rooms this person owns or belongs to.
   * Local FTS only; hosted mode uses a client-limited scan instead.
   */
  search(uid: string, filters: SearchFilters): SearchResult {
    return searchRooms(this.sql, uid, filters);
  }

  doc(path: string): DocRef {
    return new DocRef(this, path);
  }
  collection(path: string): CollectionRef {
    return new CollectionRef(this, checkPath(path, "col"));
  }
  batch() {
    const writes = new Writes();
    return Object.assign(writes, { commit: () => this.write(writes.ops) });
  }

  /**
   * Delete a document and every nested path under it (`rooms/{id}/…`).
   * Used by `deleteRoom` so local mode matches Firestore recursive delete.
   */
  deleteSubtree(path: string): Promise<void> {
    checkPath(path, "doc");
    const rows = this.sql.prepare("SELECT path FROM docs WHERE path = ? OR path LIKE ?").all(path, `${path}/%`) as { path: string }[];
    return this.write(rows.map((row) => ({ type: "delete", path: row.path })));
  }

  /** Une seule écriture ou transaction à la fois : une transaction lit puis écrit sans que rien ne s'intercale. */
  private exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }

  write(ops: Op[]): Promise<void> {
    return this.exclusive(() => this.apply(ops));
  }

  runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const tx = new Transaction();
      const result = await fn(tx);
      this.apply(tx.ops);
      return result;
    });
  }

  read(path: string): Data | null {
    const row = this.sql.prepare("SELECT data FROM docs WHERE path = ?").get(path) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Data) : null;
  }

  runQuery(path: string, spec: QuerySpec): QuerySnapshot {
    checkPath(path, "col");
    const field = (f: string) => {
      if (!FIELD.test(f)) throw new Error(`Champ invalide : « ${f} »`);
      return `json_extract(data, '$.${f.split(".").map((p) => `"${p}"`).join(".")}')`;
    };
    let query = "SELECT path, data FROM docs WHERE parent = ?";
    const args: SQLInputValue[] = [path];
    for (const [f, value] of spec.where ?? []) {
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") throw new Error("Valeur de filtre non prise en charge");
      query += ` AND ${field(f)} = ?`;
      args.push(typeof value === "boolean" ? Number(value) : value);
    }
    if (spec.orderBy) {
      const [f, dir] = spec.orderBy;
      // Comme Firestore : un document sans le champ de tri n'apparaît pas.
      query += ` AND ${field(f)} IS NOT NULL ORDER BY ${field(f)} ${dir === "desc" ? "DESC" : "ASC"}, rowid ${dir === "desc" ? "DESC" : "ASC"}`;
    } else query += " ORDER BY path";
    // array-contains is filtered in memory, so the SQL limit must not run first.
    if (spec.limit !== undefined && !spec.arrayContains?.length) {
      query += " LIMIT ?";
      args.push(Math.max(0, Math.floor(spec.limit)));
    }
    let rows = this.sql.prepare(query).all(...args) as { path: string; data: string }[];
    if (spec.arrayContains?.length) {
      rows = rows.filter((row) => {
        const data = JSON.parse(row.data) as Data;
        return spec.arrayContains!.every(([f, value]) => {
          if (!FIELD.test(f) || f.includes(".")) return false;
          const list = data[f];
          return Array.isArray(list) && list.includes(value);
        });
      });
      if (spec.limit !== undefined) rows = rows.slice(0, Math.max(0, Math.floor(spec.limit)));
    }
    return new QuerySnapshot(rows.map((r) => new DocSnapshot(new DocRef(this, r.path), JSON.parse(r.data) as Data)));
  }

  /** Tout ou rien : si une écriture échoue, aucune n'est gardée. */
  private apply(ops: Op[]): void {
    if (ops.length === 0) return;
    const born: [string, Data][] = [];
    const touched = new Set<string>();
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      for (const op of ops) {
        checkPath(op.path, "doc");
        const before = this.read(op.path);
        touched.add(parentOf(op.path));
        if (op.type === "delete") {
          this.sql.prepare("DELETE FROM docs WHERE path = ?").run(op.path);
          syncSearchForWrite(this.sql, op.path, before, null);
          continue;
        }
        let after: Data;
        if (op.type === "update") {
          if (!before) throw new Error(`Document introuvable : ${op.path}`);
          after = applyUpdate(before, op.data);
        } else after = op.merge && before ? deepMerge(before, plain(op.data)) : plain(op.data);
        // UPSERT (et non REPLACE) : le document garde son rang d'arrivée, qui départage les égalités de tri.
        this.sql
          .prepare("INSERT INTO docs (path, parent, data) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data")
          .run(op.path, parentOf(op.path), JSON.stringify(after));
        syncSearchForWrite(this.sql, op.path, before, after);
        if (!before) born.push([op.path, after]);
      }
      this.sql.exec("COMMIT");
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
    // Les écoutes sont prévenues après coup : elles peuvent écrire à leur tour sans bloquer la file.
    setImmediate(() => {
      for (const [path, data] of born) for (const l of this.created) l(path, plain(data));
      for (const l of this.changed) l([...touched]);
    });
  }

  onCreated(listener: CreatedListener) {
    this.created.add(listener);
    return () => void this.created.delete(listener);
  }
  onChanged(listener: ChangedListener) {
    this.changed.add(listener);
    return () => void this.changed.delete(listener);
  }
  close() {
    this.created.clear();
    this.changed.clear();
    this.sql.close();
  }
}
