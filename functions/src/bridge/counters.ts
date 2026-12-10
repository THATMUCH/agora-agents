/**
 * Targeted updates of rooms/{id}.bridge fields.
 * Never rewrite the whole bridge map from a stale snapshot (that can resurrect
 * enabled:true or an old allow-list when concurrent with owner config changes).
 *
 * Uses a transactional dotted-path update so the same code runs on Firestore and
 * local SQLite without importing firebase-admin/firestore FieldValue (which the
 * local bundle must not pull in).
 */
import { adminDb } from "../admin.js";
import { asRoomBridge } from "./model.js";

/** Increment only `bridge.droppedCount`. */
export async function bumpDroppedCount(roomId: string): Promise<void> {
  const ref = adminDb().doc(`rooms/${roomId}`);
  await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const data = snap.data() as Record<string, unknown> | undefined;
    const bridge = asRoomBridge(data?.bridge);
    if (!bridge) return;
    tx.update(ref, { "bridge.droppedCount": bridge.droppedCount + 1 });
  });
}

/** Disable the bridge without touching chatId, allow-list, or hasToken. */
export async function setBridgeEnabledFalse(roomId: string): Promise<void> {
  await adminDb().doc(`rooms/${roomId}`).update({ "bridge.enabled": false });
}
