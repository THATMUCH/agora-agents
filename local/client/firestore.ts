// Remplace `firebase/firestore` dans la version locale : mêmes fonctions (celles que l'interface utilise),
// servies par le salon de cet ordinateur. Un seul flux d'événements signale les collections modifiées.
// Room fields such as `busyInputDefault`, `turn.queuedHuman` and `turn.steers` (busy-input / issue #129)
// are ordinary document fields — no client-side schema change is required.

export interface Database {
  kind: "db";
}
export interface Ref {
  kind: "doc" | "col";
  path: string;
  id: string;
}
interface Constraint {
  where?: [string, unknown];
  orderBy?: [string, "asc" | "desc"];
  limit?: number;
}
interface QueryTarget {
  kind: "query";
  path: string;
  constraints: Constraint[];
}

export interface DocumentData {
  [field: string]: any;
}
export interface DocSnapshot {
  id: string;
  data(): DocumentData;
  exists(): boolean;
}
export interface Snapshot {
  docs: DocSnapshot[];
  id: string;
  data(): DocumentData | undefined;
  exists(): boolean;
}

const ref = (kind: Ref["kind"], path: string): Ref => ({ kind, path, id: path.slice(path.lastIndexOf("/") + 1) });
const join = (parent: Database | Ref, segments: string[]) => [...(parent.kind === "db" ? [] : [parent.path]), ...segments].join("/");
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

export const collection = (parent: Database | Ref, ...segments: string[]) => ref("col", join(parent, segments));
export function doc(parent: Database | Ref, ...segments: string[]) {
  return ref("doc", join(parent, segments.length === 0 && parent.kind === "col" ? [randomId()] : segments));
}

export const where = (field: string, op: "==", value: unknown): Constraint => ({ where: [field, value] });
export const orderBy = (field: string, dir: "asc" | "desc" = "asc"): Constraint => ({ orderBy: [field, dir] });
export const limit = (n: number): Constraint => ({ limit: n });
export const query = (col: Ref, ...constraints: Constraint[]): QueryTarget => ({ kind: "query", path: col.path, constraints });

async function post(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out?.error?.message ?? `Salon local : erreur ${res.status}`);
  return out;
}

interface Sub {
  watched: string;
  request: unknown;
  isDoc: boolean;
  next: (s: Snapshot) => void;
  error: (e: Error) => void;
  active: boolean;
  busy: boolean;
  again: boolean;
  last: string;
}
const subs = new Set<Sub>();
let events: EventSource | null = null;

async function refresh(sub: Sub) {
  if (sub.busy) return void (sub.again = true);
  sub.busy = true;
  try {
    do {
      sub.again = false;
      const { docs } = (await post("/api/db/query", sub.request)) as { docs: { id: string; data: DocumentData }[] };
      const text = JSON.stringify(docs);
      if (!sub.active || text === sub.last) continue;
      sub.last = text;
      const snaps = docs.map((d) => ({ id: d.id, data: () => d.data, exists: () => true }));
      const first = sub.isDoc ? snaps[0] : undefined;
      sub.next({ docs: snaps, id: first?.id ?? "", data: () => first?.data(), exists: () => !!first });
    } while (sub.again && sub.active);
  } catch (e) {
    sub.error(e as Error);
  } finally {
    sub.busy = false;
  }
}

function listen() {
  if (events) return;
  events = new EventSource("/api/events");
  // À la (re)connexion on relit tout : aucun changement n'est perdu.
  events.onopen = () => subs.forEach((s) => void refresh(s));
  events.onmessage = (m) => {
    const changed = new Set(JSON.parse(m.data) as string[]);
    subs.forEach((s) => changed.has(s.watched) && void refresh(s));
  };
}

export function onSnapshot(target: Ref | QueryTarget, next: (s: Snapshot) => void, error: (e: Error) => void = console.error): () => void {
  const isDoc = target.kind === "doc";
  const constraints = target.kind === "query" ? target.constraints : [];
  const sub: Sub = {
    watched: isDoc ? target.path.slice(0, target.path.lastIndexOf("/")) : target.path,
    request: {
      path: target.path,
      doc: isDoc,
      where: constraints.flatMap((c) => (c.where ? [c.where] : [])),
      orderBy: constraints.find((c) => c.orderBy)?.orderBy,
      limit: constraints.find((c) => c.limit !== undefined)?.limit,
    },
    isDoc,
    next,
    error,
    active: true,
    busy: false,
    again: false,
    last: "",
  };
  subs.add(sub);
  listen();
  void refresh(sub);
  return () => {
    sub.active = false;
    subs.delete(sub);
  };
}

// Les écritures partent une par une, dans l'ordre où elles ont été demandées.
let queue: Promise<unknown> = Promise.resolve();
function write(op: "set" | "update" | "delete", path: string, data?: unknown): Promise<void> {
  const done = queue.then(() => post("/api/db/write", { op, path, data }));
  queue = done.catch(() => {});
  return done.then(() => {});
}

export const setDoc = (target: Ref, data: object) => write("set", target.path, data);
export const updateDoc = (target: Ref, data: object) => write("update", target.path, data);
export const deleteDoc = (target: Ref) => write("delete", target.path);
export async function addDoc(col: Ref, data: object): Promise<Ref> {
  const target = doc(col);
  await write("set", target.path, data);
  return target;
}
