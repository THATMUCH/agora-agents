import { getAuth } from "firebase-admin/auth";
import { adminDb } from "../admin.js";
import { isAllowed } from "../access.js";
import { apiBotDriver } from "../apiBotDriver.js";
import { evictBridgeDeliveries } from "../bridge/deliveries.js";
import { botCryptoKey, BOT_API_CRYPTO_KEY } from "../botSecrets.js";
import { Engine } from "../engine.js";
import { roomPort } from "../enginePort.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { assessWebhook } from "./assessWebhook.js";
import { DEFAULT_SCHEDULE_TTL_MS, nextRunAfter, scheduleAction } from "./cron.js";
import { renderTemplate } from "./renderTemplate.js";
import { deliveryIsLive, evictDeliveries, readRoutine, releaseDedupe, rememberDelivery, reserveDedupe, writeRoutineError, type StoredRoutine } from "./store.js";
import type { RoutineGrant } from "./turn.js";
import type { WebhookProvider } from "./webhookVerify.js";

/** Crypto key for sealing / driving API bots. Empty when the secret is unset. */
export function routineCryptoKey(): string {
  try {
    return BOT_API_CRYPTO_KEY.value() || botCryptoKey();
  } catch {
    return botCryptoKey();
  }
}

const PROVIDERS = new Set<WebhookProvider>(["github", "stripe", "slack", "standard"]);

async function ownerAllowed(uid: string): Promise<boolean> {
  try {
    return isAllowed((await getAuth().getUser(uid)).email);
  } catch {
    return false;
  }
}

/** Gives the bot the floor through the orchestrator. API bots are driven; MCP bots still post themselves. */
export async function deliverRoutine(
  routine: StoredRoutine & { id: string },
  input: { text: string; firedAt: number; dedupeKey: string; now: number; cryptoKey?: string },
): Promise<RoutineGrant> {
  if (!(await ownerAllowed(routine.ownerUid))) {
    await writeRoutineError(routine.id, "account not allowed");
    return { ok: false, reason: "rejected" };
  }
  const room = await adminDb().doc(`rooms/${routine.roomId}`).get();
  const roomData = room.data();
  if (roomData?.ownerUid !== routine.ownerUid || isRoomArchived(roomData)) {
    await writeRoutineError(routine.id, "room not found");
    return { ok: false, reason: "rejected" };
  }
  const cryptoKey = typeof input.cryptoKey === "string" ? input.cryptoKey : routineCryptoKey();
  const engine = new Engine(
    roomPort(routine.roomId, routine.ownerUid),
    null,
    () => input.now,
    apiBotDriver(routine.roomId, routine.ownerUid, cryptoKey),
  );
  const grant = await engine.grantRoutine({
    botId: routine.botId,
    name: routine.name,
    text: input.text,
    firedAt: input.firedAt,
    ttlMs: routine.ttlMs,
    dedupeKey: input.dedupeKey,
  });
  await writeRoutineError(routine.id, grant.ok ? "" : grant.reason);
  return grant;
}

async function fireSchedule(id: string, now: number): Promise<void> {
  const db = adminDb();
  const ref = db.doc(`routines/${id}`);
  const slot = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as Record<string, unknown> | undefined;
    if (!cur || cur.enabled !== true || cur.triggerType !== "schedule" || typeof cur.cron !== "string") return null;
    const nextRunAt = Number(cur.nextRunAt);
    const ttl = typeof cur.ttlMs === "number" ? cur.ttlMs : DEFAULT_SCHEDULE_TTL_MS;
    const action = scheduleAction(nextRunAt, now, ttl);
    if (action === "wait") return null;
    let upcoming: number;
    try {
      upcoming = nextRunAfter(cur.cron, now, typeof cur.timezone === "string" ? cur.timezone : "UTC");
    } catch {
      tx.update(ref, { enabled: false, lastError: "invalid cron" });
      return null;
    }
    const patch: Record<string, unknown> = { nextRunAt: upcoming, lastError: action === "skip" ? "skipped: stale" : "" };
    if (action === "fire") patch.lastFiredAt = now;
    tx.update(ref, patch);
    return action === "fire" ? nextRunAt : null;
  });
  if (slot === null) return;
  const routine = await readRoutine(id);
  if (!routine) return;
  const text = renderTemplate(routine.prompt, { event: "schedule", body: { name: routine.name, firedAt: slot }, headers: {}, output: "" });
  await deliverRoutine(routine, { text, firedAt: slot, dedupeKey: `schedule:${id}:${slot}`, now });
}

/** One pass over enabled routines. Safe to call every minute from Cloud Scheduler or the local process. */
export async function runDueRoutines(now = Date.now()): Promise<void> {
  await evictDeliveries(now).catch((e) => console.error("routine deliveries", (e as Error).message));
  await evictBridgeDeliveries(now).catch((e) => console.error("bridge deliveries", (e as Error).message));
  const snap = await adminDb().collection("routines").where("enabled", "==", true).get();
  for (const doc of snap.docs) {
    if (doc.data().triggerType !== "schedule") continue;
    try {
      await fireSchedule(doc.id, now);
    } catch (e) {
      console.error("routine", doc.id, (e as Error).message);
    }
  }
}

function headerBag(raw: Record<string, string | string[] | undefined> | undefined): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw ?? {})) out[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
  return out;
}

/**
 * Webhook entry. 401 hides whether the routine exists. 503 means the room is busy and the
 * provider may retry. 204 means the delivery was accepted and will not be run again.
 */
export async function acceptWebhook(routineId: string, rawBody: string, headers: Record<string, string | string[] | undefined> | undefined, now = Date.now()): Promise<number> {
  const routine = await readRoutine(routineId);
  const provider = routine?.provider;
  const known = !!provider && PROVIDERS.has(provider);
  const verdict = assessWebhook(
    {
      enabled: !!routine && routine.triggerType === "webhook" && routine.enabled && known,
      provider: known && provider ? provider : "github",
      secret: routine?.triggerType === "webhook" && routine.secret ? routine.secret : "missing-webhook-secret",
      ...(routine?.match ? { match: routine.match } : {}),
      prompt: routine?.prompt ?? " ",
    },
    { rawBody, headers: headerBag(headers), now },
  );
  if (!routine || routine.triggerType !== "webhook" || !known) return 401;
  if (verdict.status === 401) return 401;

  const key = `${routineId}:${verdict.deliveryKey}`;
  if (verdict.status === 204) {
    await rememberDelivery(key, now);
    await writeRoutineError(routineId, verdict.reason);
    return 204;
  }
  if (await deliveryIsLive(key, now)) return 204;
  if (!(await reserveDedupe(routineId, key))) return 204;
  try {
    const grant = await deliverRoutine(routine, { text: verdict.text, firedAt: verdict.firedAt, dedupeKey: key, now });
    if (!grant.ok && grant.reason === "busy") {
      await releaseDedupe(routineId, key);
      return 503;
    }
    await rememberDelivery(key, now);
    return 204;
  } catch (e) {
    await releaseDedupe(routineId, key);
    console.error("routine webhook", (e as Error).message);
    return 500;
  }
}
