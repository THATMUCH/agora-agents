// Ce que l'interface a le droit de lire et d'écrire : l'équivalent local de `firestore.rules`.
import { assertCanAdmit } from "../../functions/src/admission/guard.js";
import type { CounterDb } from "../../functions/src/admission/ledger.js";
import { cleanCreatedRoomName, DUPLICATE_ROOM_MESSAGE, roomNameTaken } from "../../functions/src/admission/roomDraft.js";
import { isRoomArchived } from "../../functions/src/roomsLifecycle.js";
import type { Data, DocDb, Op, QuerySpec } from "./db.js";
import { checkPath } from "./db.js";

export const LOCAL_UID = "local";

export class Forbidden extends Error {}

const READ_SUB = "(messages|memory|skills|tasks|approvals|questions)";
const WRITE_SUB = "(messages|memory|skills|tasks)";
const ROOM = /^rooms\/[^/]+$/;
const ROOM_SUB_COL = new RegExp(`^rooms/[^/]+/${READ_SUB}$`);
const ROOM_SUB_DOC = new RegExp(`^rooms/[^/]+/${WRITE_SUB}/[^/]+$`);

const deny = (path: string): never => {
  throw new Forbidden(`Accès refusé : ${path}`);
};

export interface QueryRequest extends QuerySpec {
  path: string;
  doc?: boolean;
}

/** Les jetons (`oauth_*`, `launcher_tokens`) ne sont jamais accessibles : seuls les chemins listés passent. */
export async function readForUi(db: DocDb, q: QueryRequest) {
  const path = String(q.path ?? "");
  if (q.doc) {
    checkPath(path, "doc");
    if (!ROOM.test(path) && path !== `users/${LOCAL_UID}`) deny(path);
    const snap = await db.doc(path).get();
    return { docs: snap.exists ? [{ id: snap.id, data: snap.data()! }] : [] };
  }
  checkPath(path, "col");
  const spec: QuerySpec = { where: q.where, orderBy: q.orderBy, limit: q.limit };
  if (path === "rooms" || path === "bots") spec.where = [...(spec.where ?? []).filter(([f]) => f !== "ownerUid"), ["ownerUid", LOCAL_UID]];
  else if (!ROOM_SUB_COL.test(path)) deny(path);
  const snap = db.runQuery(path, spec);
  return { docs: snap.docs.map((d) => ({ id: d.id, data: d.data()! })) };
}

export async function writeForUi(db: DocDb, raw: { op?: unknown; path?: unknown; data?: unknown }) {
  const op = raw.op;
  const path = String(raw.path ?? "");
  checkPath(path, "doc");
  if (op !== "set" && op !== "update" && op !== "delete") deny(path);
  const data = (raw.data ?? {}) as Data;
  if (op !== "delete" && (typeof data !== "object" || Array.isArray(data))) deny(path);
  if (path === `users/${LOCAL_UID}`) {
    if (op !== "set" && op !== "update") deny(path);
    const keys = Object.keys(data);
    const rawIds: unknown = data.inboxReadIds;
    const readIds = Array.isArray(rawIds) ? rawIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 200) : [];
    if (keys.some((key) => key !== "inboxReadIds") || !Array.isArray(rawIds) || readIds.length !== rawIds.length || readIds.length > 500) deny(path);
    await db.write([{ type: "set", path, data: { inboxReadIds: readIds }, merge: true }]);
    return;
  }
  if (ROOM.test(path)) {
    if (op === "delete") deny(path);
    if (op === "set" && (data.ownerUid !== LOCAL_UID || "shared" in data || db.read(path))) deny(path);
    if (op === "update" && Object.keys(data).some((k) => { const head = k.split(".")[0]; return head === "ownerUid" || head === "shared" || head === "bridge"; })) deny(path);
    if (op === "set" && "bridge" in data) deny(path);
  } else if (!ROOM_SUB_DOC.test(path) || !db.read(path.split("/").slice(0, 2).join("/"))) deny(path);
  else if (isRoomArchived(db.read(path.split("/").slice(0, 2).join("/")))) deny(path);
  // A new room is an admission. Updates of a room that already exists are not.
  // A duplicate name is refused before the counter, so a rejected create does not spend a slot.
  if (ROOM.test(path) && op === "set" && !db.read(path)) {
    const name = cleanCreatedRoomName(data.name);
    const taken = name && roomNameTaken(name, db.runQuery("rooms", {}).docs.map((doc) => doc.data()?.name));
    if (taken) throw Object.assign(new Error(DUPLICATE_ROOM_MESSAGE), { status: 409 });
    await assertCanAdmit("room", LOCAL_UID, Date.now(), db as unknown as CounterDb);
  }
  await db.write([{ type: op, path, data } as Op]);
}
