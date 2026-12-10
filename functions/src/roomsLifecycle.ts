import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { deleteBridgeForRoom, disableBridgeOnArchive } from "./bridge/store.js";
import { IDLE_TURN } from "./engine.js";
import { safeRoomId } from "./sharedBoard.js";

/** Known subcollections under a room (fallback when listCollections is unavailable). */
export const ROOM_SUBCOLLECTIONS = ["messages", "memory", "skills", "tasks", "approvals", "questions", "presence"] as const;

const BATCH = 400;

/** True when the room document carries a finite positive `archivedAt`. */
export function isRoomArchived(data: { archivedAt?: unknown } | null | undefined): boolean {
  const at = data?.archivedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0;
}

/** Active = not archived. The account must keep at least one active room. */
export function isRoomActive(data: { archivedAt?: unknown } | null | undefined): boolean {
  return !!data && !isRoomArchived(data);
}

/** Owner-only load of a room. Missing or foreign rooms become not-found. */
export async function loadOwnedRoom(uid: string, roomId: string): Promise<{ id: string; data: Record<string, unknown> }> {
  if (!safeRoomId(roomId)) throw new HttpsError("invalid-argument", "Salon inconnu.");
  const snap = await adminDb().doc(`rooms/${roomId}`).get();
  const data = snap.data() as Record<string, unknown> | undefined;
  if (!snap.exists || !data || data.ownerUid !== uid) throw new HttpsError("not-found", "Salon introuvable.");
  return { id: snap.id, data };
}

async function listOwnedRooms(uid: string) {
  const snap = await adminDb().collection("rooms").where("ownerUid", "==", uid).get();
  return snap.docs.map((doc) => ({ id: doc.id, data: doc.data() as Record<string, unknown> }));
}

/**
 * Hide or restore a room. Archive sets `archivedAt` and clears `turn` so bots
 * cannot keep the floor. Refuses archiving the last active room. Does not free
 * the admission budget.
 */
export async function setRoomArchivedFor(uid: string, roomId: string, archived: boolean, now: number): Promise<{ id: string; archivedAt: number | null }> {
  await loadOwnedRoom(uid, roomId);
  if (archived) {
    const mine = await listOwnedRooms(uid);
    const otherActive = mine.some((room) => room.id !== roomId && isRoomActive(room.data));
    if (!otherActive) throw new HttpsError("failed-precondition", "Tu dois garder au moins un salon actif.");
  }
  const archivedAt = archived ? now : null;
  const patch: Record<string, unknown> = { archivedAt };
  if (archived) patch.turn = { ...IDLE_TURN, since: now };
  await adminDb().doc(`rooms/${roomId}`).update(patch);
  if (archived) await disableBridgeOnArchive(roomId);
  return { id: roomId, archivedAt };
}

async function deleteQueryDocs(path: string): Promise<number> {
  let removed = 0;
  for (;;) {
    const snap = await adminDb().collection(path).limit(BATCH).get();
    if (snap.empty) return removed;
    const batch = adminDb().batch();
    for (const doc of snap.docs) batch.delete(doc.ref);
    await batch.commit();
    removed += snap.docs.length;
    if (snap.docs.length < BATCH) return removed;
  }
}

type RoomRef = {
  listCollections?: () => Promise<Array<{ path: string }>>;
  delete(): Promise<void>;
};

type RoomDb = {
  doc(path: string): RoomRef;
  recursiveDelete?: (ref: RoomRef) => Promise<void>;
  /** Local SQLite: delete `path` and every `path/...` child. */
  deleteSubtree?: (path: string) => Promise<void>;
};

async function deleteRoutinesForRoom(uid: string, roomId: string): Promise<void> {
  const routines = await adminDb().collection("routines").where("roomId", "==", roomId).get();
  if (routines.empty) return;
  const batch = adminDb().batch();
  let n = 0;
  for (const doc of routines.docs) {
    if ((doc.data() as { ownerUid?: unknown }).ownerUid === uid) {
      batch.delete(doc.ref);
      n += 1;
    }
  }
  if (n) await batch.commit();
}

/** Assert the room is still owned, archived, and that another active room exists. */
async function assertDeletable(uid: string, roomId: string, peerIds: string[]): Promise<void> {
  const db = adminDb();
  const ref = db.doc(`rooms/${roomId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!snap.exists || !data || data.ownerUid !== uid) throw new HttpsError("not-found", "Salon introuvable.");
    if (!isRoomArchived(data)) throw new HttpsError("failed-precondition", "Archive ce salon avant de le supprimer.");
    let hasActive = false;
    for (const id of peerIds) {
      const peer = await tx.get(db.doc(`rooms/${id}`));
      const peerData = peer.data() as Record<string, unknown> | undefined;
      if (peer.exists && peerData?.ownerUid === uid && isRoomActive(peerData)) {
        hasActive = true;
        break;
      }
    }
    if (!hasActive) throw new HttpsError("failed-precondition", "Tu dois garder au moins un salon actif.");
  });
}

/**
 * Delete the room document and every nested document under it.
 * Prefers Firestore `recursiveDelete`, then local `deleteSubtree`, then
 * `listCollections`, then the known subcollection list.
 */
export async function wipeRoomTree(roomId: string): Promise<void> {
  const db = adminDb() as unknown as RoomDb;
  const ref = db.doc(`rooms/${roomId}`);
  if (typeof db.recursiveDelete === "function") {
    await db.recursiveDelete(ref);
    return;
  }
  if (typeof db.deleteSubtree === "function") {
    await db.deleteSubtree(`rooms/${roomId}`);
    return;
  }
  if (typeof ref.listCollections === "function") {
    for (const col of await ref.listCollections()) await deleteQueryDocs(col.path);
  } else {
    for (const name of ROOM_SUBCOLLECTIONS) await deleteQueryDocs(`rooms/${roomId}/${name}`);
  }
  await ref.delete();
}

/**
 * Permanently remove an archived room the caller owns. Requires archive first.
 * "Last room" means the last *active* room: delete is refused when the account
 * has no other non-archived room. Ownership, archive flag and the active-peer
 * count are re-checked in a transaction before the cascade. Does not reset the
 * admission counter.
 */
export async function deleteRoomFor(uid: string, roomId: string): Promise<{ id: string }> {
  const owned = await loadOwnedRoom(uid, roomId);
  if (!isRoomArchived(owned.data)) throw new HttpsError("failed-precondition", "Archive ce salon avant de le supprimer.");

  const mine = await listOwnedRooms(uid);
  const peerIds = mine.filter((room) => room.id !== roomId).map((room) => room.id);
  if (!mine.some((room) => room.id !== roomId && isRoomActive(room.data))) {
    throw new HttpsError("failed-precondition", "Tu dois garder au moins un salon actif.");
  }

  await deleteRoutinesForRoom(uid, roomId);
  await deleteBridgeForRoom(roomId);
  await assertDeletable(uid, roomId, peerIds);
  await wipeRoomTree(roomId);
  return { id: roomId };
}

/** Share token hash on the room doc, if present (used to clear `room_shares` on delete). */
export function roomShareTokenHash(data: Record<string, unknown> | null | undefined): string {
  const raw = data?.share;
  if (!raw || typeof raw !== "object") return "";
  const hash = (raw as { tokenHash?: unknown }).tokenHash;
  return typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) ? hash : "";
}
