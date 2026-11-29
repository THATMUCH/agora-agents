import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { BOT_API_CRYPTO_KEY } from "./botSecrets.js";
import { requireUser } from "./oauthHttp.js";
import { acceptWebhook, runDueRoutines } from "./routines/run.js";
import { createRoutineFor, deleteRoutineFor, listRoutinesFor, setRoutineEnabledFor } from "./routines/store.js";

const REGION = "europe-west1";
const callableOpts = { region: REGION, invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };
/** Routines may grant the floor to an API bot, so they need the sealing key. */
const routineSecrets = [BOT_API_CRYPTO_KEY];

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Saves a routine for the signed-in owner. The webhook secret is returned nowhere. */
export const createRoutine = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  return createRoutineFor(uid, request.data ?? {});
});

export const listRoutines = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  return { routines: await listRoutinesFor(uid, roomId || undefined) };
});

export const setRoutineEnabled = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as { id?: unknown; enabled?: unknown };
  if (typeof data.enabled !== "boolean" || typeof data.id !== "string") throw new HttpsError("invalid-argument", "Routine introuvable.");
  return setRoutineEnabledFor(uid, data.id, data.enabled);
});

export const deleteRoutine = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const id = str((request.data as { id?: unknown } | undefined)?.id);
  if (!id) throw new HttpsError("invalid-argument", "Routine introuvable.");
  return deleteRoutineFor(uid, id);
});

/** Every minute, in the cloud and in the local process. Fires schedule slots that are due. */
export const routinesTick = onSchedule(
  { schedule: "every 1 minutes", region: REGION, timeoutSeconds: 120, maxInstances: 1, secrets: routineSecrets },
  async () => {
    await runDueRoutines(Date.now());
  },
);

type HookReq = {
  method?: string;
  path?: string;
  rawBody?: Buffer | string;
  headers?: Record<string, string | string[] | undefined>;
};
type HookRes = { status(code: number): HookRes; end(body?: string): void; setHeader?(name: string, value: string): void };

/** Public webhook. The body is the raw bytes the signature was computed over. */
export const routineWebhook = onRequest(
  { region: REGION, invoker: "public", cors: false, maxInstances: 10, timeoutSeconds: 120, secrets: routineSecrets },
  async (req, res) => {
  const request = req as HookReq;
  const response = res as unknown as HookRes;
  response.setHeader?.("Cache-Control", "no-store");
  const id = String(request.path ?? "").split("?")[0].split("/").filter(Boolean).pop() ?? "";
  const raw = typeof request.rawBody === "string" ? request.rawBody : Buffer.isBuffer(request.rawBody) ? request.rawBody.toString("utf8") : "";
  if (request.method !== "POST" || !raw) {
    response.status(401).end();
    return;
  }
  const status = await acceptWebhook(id, raw, request.headers, Date.now());
  response.status(status).end();
});
