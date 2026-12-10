/**
 * Replay protection for Telegram update_id values.
 * Documents live under bridge_deliveries/{roomId}_{updateId} with expiresAt.
 * Claim is create-if-absent (transactional); callers must claim only after they
 * decide the update is handled (accepted or deliberately dropped), never before a 429.
 */
import { adminDb } from "../admin.js";

export const BRIDGE_DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;

const UPDATE_ID = /^\d{1,20}$/;

export function bridgeDeliveryPath(roomId: string, updateId: string): string {
  return `bridge_deliveries/${roomId}_${updateId}`;
}

/**
 * Atomically reserve this delivery. `duplicate` means it was already handled
 * (and not expired). Concurrent callers: only one gets `new`.
 */
export async function claimBridgeDelivery(roomId: string, updateId: string, now: number): Promise<"new" | "duplicate"> {
  if (!UPDATE_ID.test(updateId)) return "duplicate";
  const ref = adminDb().doc(bridgeDeliveryPath(roomId, updateId));
  return adminDb().runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      const exp = Number((existing.data() as { expiresAt?: number } | undefined)?.expiresAt) || 0;
      if (exp > now) return "duplicate";
    }
    tx.set(ref, { roomId, updateId, expiresAt: now + BRIDGE_DELIVERY_TTL_MS });
    return "new";
  });
}

/** Drop a claim so Telegram can retry after a failed message write. */
export async function releaseBridgeDelivery(roomId: string, updateId: string): Promise<void> {
  if (!UPDATE_ID.test(updateId)) return;
  await adminDb().doc(bridgeDeliveryPath(roomId, updateId)).delete();
}

/** Drop expired replay keys (oldest first). Best effort; pair with a Firestore TTL policy when hosted. */
export async function evictBridgeDeliveries(now: number): Promise<void> {
  const snap = await adminDb().collection("bridge_deliveries").orderBy("expiresAt", "asc").limit(50).get();
  const batch = adminDb().batch();
  let n = 0;
  for (const doc of snap.docs) {
    if (Number(doc.data().expiresAt) > now) break;
    batch.delete(doc.ref);
    n += 1;
  }
  if (n) await batch.commit();
}
