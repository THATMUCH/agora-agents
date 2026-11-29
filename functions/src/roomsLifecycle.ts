import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { safeRoomId } from "./sharedBoard.js";

/** Subcollections under a room document. Deleted with the room. */
export const ROOM_SUBCOLLECTIONS = ["messages", "memory", "skills", "tasks", "approvals", "questions", "presence"] as const;

const BATCH = 400;

/** True when the room document carries a finite positive `archivedAt`. */
export function isRoomArchived(data: { archivedAt?: unknown } | null | undefined): boolean {
  const at = data?.archivedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0;
}

/** Owner-only load of a room. Missing or foreign rooms become not-found. */
export async function loadOwnedRoom(uid: string, roomId: string): Promise<{ id: string; data: Record<string, unknown> }> {
  if (!safeRoomId(roomId)) throw new HttpsError("invalid-argument", "Salon inconnu.");
  const snap = await adminDb().doc(`rooms/${roomId}`).get();
  const data = snap.data() as Record<string, unknown> | undefined;
  if (!snap.exists || !data || data.ownerUid !== uid) throw new HttpsError("not-found", "Salon introuvable.");
  return { id: snap.id, data };
}

/**
 * Hide or restore a room. Archive sets `archivedAt`; restore clears it.
 * Does not free the admission budget.
 */
export async function setRoomArchivedFor(uid: string, roomId: string, archived: boolean, now: number): Promise<{ id: string; archivedAt: number | null }> {
  await loadOwnedRoom(uid, roomId);
  const archivedAt = archived ? now : null;
  await adminDb().doc(`rooms/${roomId}`).update({ archivedAt });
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

/**
 * Permanently remove a room the caller owns: subcollections, routines for that
 * room, then the room document. Refuses when it is the owner's only room so the
 * account always keeps at least one. Does not reset the admission counter.
 */
export async function deleteRoomFor(uid: string, roomId: string): Promise<{ id: string }> {
  await loadOwnedRoom(uid, roomId);
  const mine = await adminDb().collection("rooms").where("ownerUid", "==", uid).get();
  if (mine.docs.length <= 1) throw new HttpsError("failed-precondition", "Tu ne peux pas supprimer ton seul salon.");

  for (const name of ROOM_SUBCOLLECTIONS) {
    await deleteQueryDocs(`rooms/${roomId}/${name}`);
  }

  const routines = await adminDb().collection("routines").where("roomId", "==", roomId).get();
  if (!routines.empty) {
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

  await adminDb().doc(`rooms/${roomId}`).delete();
  return { id: roomId };
}
