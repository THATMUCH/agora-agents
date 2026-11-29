import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "../admin.js";
import { inRoom } from "../membership.js";
import { publicOrigin } from "../oauthHttp.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { nextRunAfter } from "./cron.js";
import { cleanRoutineInput, toPublicRoutine, type PublicRoutine, type RoutineDraft } from "./model.js";

const DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
const ROUTINE_ID = /^[A-Za-z0-9]{10,40}$/;

export interface StoredRoutine extends RoutineDraft {
  ownerUid: string;
  createdAt: number;
  enabled: boolean;
  lastFiredAt?: number;
  lastError?: string;
  lastDedupe?: string;
}

type DocData = Record<string, unknown>;

function asRoutine(id: string, data: DocData | undefined): (StoredRoutine & { id: string }) | null {
  if (!data || typeof data.ownerUid !== "string" || typeof data.prompt !== "string") return null;
  const triggerType = data.triggerType === "webhook" ? "webhook" : data.triggerType === "schedule" ? "schedule" : null;
  if (!triggerType) return null;
  return {
    id,
    ownerUid: data.ownerUid,
    name: typeof data.name === "string" ? data.name : "routine",
    roomId: typeof data.roomId === "string" ? data.roomId : "",
    botId: typeof data.botId === "string" ? data.botId : "",
    prompt: data.prompt,
    enabled: data.enabled === true,
    triggerType,
    ...(typeof data.cron === "string" ? { cron: data.cron } : {}),
    ...(typeof data.timezone === "string" ? { timezone: data.timezone } : {}),
    ...(data.provider === "github" || data.provider === "stripe" || data.provider === "slack" || data.provider === "standard" ? { provider: data.provider } : {}),
    ...(typeof data.secret === "string" ? { secret: data.secret } : {}),
    ...(typeof data.match === "string" ? { match: data.match } : {}),
    ...(typeof data.ttlMs === "number" ? { ttlMs: data.ttlMs } : {}),
    ...(typeof data.nextRunAt === "number" ? { nextRunAt: data.nextRunAt } : {}),
    createdAt: typeof data.createdAt === "number" ? data.createdAt : 0,
    ...(typeof data.lastFiredAt === "number" ? { lastFiredAt: data.lastFiredAt } : {}),
    ...(typeof data.lastError === "string" ? { lastError: data.lastError } : {}),
    ...(typeof data.lastDedupe === "string" ? { lastDedupe: data.lastDedupe } : {}),
  };
}

export async function createRoutineFor(uid: string, raw: unknown, now = Date.now()): Promise<PublicRoutine> {
  const cleaned = cleanRoutineInput(raw, now);
  if (!cleaned.ok) throw new HttpsError("invalid-argument", cleaned.error);
  const db = adminDb();
  const room = await db.doc(`rooms/${cleaned.value.roomId}`).get();
  const roomData = room.data();
  if (!room.exists || roomData?.ownerUid !== uid || isRoomArchived(roomData)) throw new HttpsError("permission-denied", "Salon introuvable.");
  const bot = await db.doc(`bots/${cleaned.value.botId}`).get();
  const botData = bot.data();
  if (!bot.exists || botData?.ownerUid !== uid || !inRoom(roomData?.botIds, cleaned.value.botId)) throw new HttpsError("permission-denied", "Ce bot n'est pas dans ce salon.");
  const ref = db.collection("routines").doc();
  await ref.set({ ...cleaned.value, ownerUid: uid, createdAt: now, lastError: "" });
  return toPublicRoutine(ref.id, { ...cleaned.value, createdAt: now }, publicOrigin());
}

export async function listRoutinesFor(uid: string, roomId?: string): Promise<PublicRoutine[]> {
  const snap = await adminDb().collection("routines").where("ownerUid", "==", uid).get();
  return snap.docs
    .map((doc) => asRoutine(doc.id, doc.data()))
    .filter((routine): routine is StoredRoutine & { id: string } => !!routine && (!roomId || routine.roomId === roomId))
    .map((routine) => toPublicRoutine(routine.id, routine, publicOrigin()))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function readRoutine(id: string): Promise<(StoredRoutine & { id: string }) | null> {
  if (!ROUTINE_ID.test(id)) return null;
  const snap = await adminDb().doc(`routines/${id}`).get();
  return asRoutine(id, snap.data());
}

export async function setRoutineEnabledFor(uid: string, id: string, enabled: boolean, now = Date.now()): Promise<{ id: string; enabled: boolean }> {
  const routine = await readRoutine(id);
  if (!routine || routine.ownerUid !== uid) throw new HttpsError("permission-denied", "Routine introuvable.");
  const patch: DocData = { enabled };
  if (enabled && routine.triggerType === "schedule" && routine.cron) {
    try {
      patch.nextRunAt = nextRunAfter(routine.cron, now, routine.timezone || "UTC");
      patch.lastError = "";
    } catch {
      throw new HttpsError("failed-precondition", "Expression cron invalide.");
    }
  }
  await adminDb().doc(`routines/${id}`).update(patch);
  return { id, enabled };
}

export async function deleteRoutineFor(uid: string, id: string): Promise<{ id: string }> {
  const routine = await readRoutine(id);
  if (!routine || routine.ownerUid !== uid) throw new HttpsError("permission-denied", "Routine introuvable.");
  await adminDb().doc(`routines/${id}`).delete();
  return { id };
}

const deliveryPath = (key: string) => `routineDeliveries/${createHash("sha256").update(key).digest("hex")}`;

export async function deliveryIsLive(key: string, now: number): Promise<boolean> {
  const exp = Number((await adminDb().doc(deliveryPath(key)).get()).data()?.expiresAt) || 0;
  return exp > now;
}

export async function rememberDelivery(key: string, now: number): Promise<void> {
  await adminDb().doc(deliveryPath(key)).set({ expiresAt: now + DELIVERY_TTL_MS });
}

/** One writer wins. False means this key is already reserved on the routine. */
export async function reserveDedupe(id: string, key: string): Promise<boolean> {
  const ref = adminDb().doc(`routines/${id}`);
  return adminDb().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as { lastDedupe?: string } | undefined;
    if (!cur || cur.lastDedupe === key) return false;
    tx.update(ref, { lastDedupe: key });
    return true;
  });
}

export async function releaseDedupe(id: string, key: string): Promise<void> {
  const ref = adminDb().doc(`routines/${id}`);
  await adminDb().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as { lastDedupe?: string } | undefined;
    if (cur?.lastDedupe === key) tx.update(ref, { lastDedupe: "" });
  });
}

/** Drops expired replay keys, oldest first. Best effort: a full scan is not required for correctness. */
export async function evictDeliveries(now: number): Promise<void> {
  const snap = await adminDb().collection("routineDeliveries").orderBy("expiresAt", "asc").limit(50).get();
  const batch = adminDb().batch();
  let n = 0;
  for (const doc of snap.docs) {
    if (Number(doc.data().expiresAt) > now) break;
    batch.delete(doc.ref);
    n += 1;
  }
  if (n) await batch.commit();
}

export async function writeRoutineError(id: string, lastError: string): Promise<void> {
  try {
    await adminDb().doc(`routines/${id}`).update({ lastError });
  } catch (e) {
    console.error("routine status", (e as Error).message);
  }
}
