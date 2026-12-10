import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { BOT_API_CRYPTO_KEY } from "./botSecrets.js";
import { acceptTelegramInbound, roomIdFromBridgePath } from "./bridge/inbound.js";
import { clearRoomBridgeFor, configureRoomBridgeFor, getRoomBridgeFor, setRoomBridgeEnabledFor } from "./bridge/store.js";
import { requireUser } from "./oauthHttp.js";

const REGION = "europe-west1";
const callableOpts = {
  region: REGION,
  secrets: [BOT_API_CRYPTO_KEY],
  invoker: "public" as const,
  cors: true,
  maxInstances: 3,
  timeoutSeconds: 60,
};

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Read public bridge config for a room the caller owns (never includes tokens). */
export const getRoomBridge = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  return getRoomBridgeFor(uid, roomId);
});

/** Save chat id, allow-list and optional bot token (sealed). Off until setRoomBridgeEnabled. */
export const configureRoomBridge = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  return configureRoomBridgeFor(uid, request.data ?? {});
});

/** One-click on/off. */
export const setRoomBridgeEnabled = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as { roomId?: unknown; enabled?: unknown };
  if (typeof data.enabled !== "boolean" || typeof data.roomId !== "string") {
    throw new HttpsError("invalid-argument", "Unknown room.");
  }
  return setRoomBridgeEnabledFor(uid, data.roomId, data.enabled);
});

/** Wipe config and sealed credentials. */
export const clearRoomBridge = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  return clearRoomBridgeFor(uid, roomId);
});

type HookReq = {
  method?: string;
  path?: string;
  rawBody?: Buffer | string;
  headers?: Record<string, string | string[] | undefined>;
};
type HookRes = { status(code: number): HookRes; end(body?: string): void; setHeader?(name: string, value: string): void };

/**
 * Public Telegram webhook: POST /bridge/telegram/{roomId}.
 * Verified with secret_token; allow-list enforced; never returns secrets.
 */
export const telegramBridgeWebhook = onRequest(
  {
    region: REGION,
    invoker: "public",
    cors: false,
    maxInstances: 10,
    timeoutSeconds: 60,
    secrets: [BOT_API_CRYPTO_KEY],
  },
  async (req, res) => {
    const request = req as HookReq;
    const response = res as unknown as HookRes;
    response.setHeader?.("Cache-Control", "no-store");
    const roomId = roomIdFromBridgePath(String(request.path ?? ""));
    const raw =
      typeof request.rawBody === "string"
        ? request.rawBody
        : Buffer.isBuffer(request.rawBody)
          ? request.rawBody.toString("utf8")
          : "";
    if (request.method !== "POST" || !raw) {
      response.status(401).end();
      return;
    }
    const status = await acceptTelegramInbound(roomId, raw, request.headers ?? {});
    response.status(status).end();
  },
);
