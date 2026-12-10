/**
 * Owner callables for configuring the room bridge. Tokens are sealed and never returned.
 */
import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "../admin.js";
import { botCryptoKey, readBotCryptoSecret } from "../botSecrets.js";
import { publicOrigin } from "../oauthHttp.js";
import { isRoomArchived, loadOwnedRoom } from "../roomsLifecycle.js";
import { safeRoomId } from "../sharedBoard.js";
import {
  asRoomBridge,
  cleanBridgeConfig,
  defaultBridge,
  toPublicBridge,
  type PublicBridge,
  type RoomBridge,
} from "./model.js";
import { setBridgeEnabledFalse } from "./counters.js";
import {
  deleteBridgeSecret,
  getBridgeSecret,
  newWebhookSecret,
  openBridgePayload,
  putBridgeSecret,
  readBridgePayload,
  sealBridgePayload,
} from "./secrets.js";
import { deleteTelegramWebhook, setTelegramWebhook } from "./telegram.js";

function crypto(): string {
  return readBotCryptoSecret() || botCryptoKey();
}

function webhookPath(roomId: string, origin = publicOrigin()): string {
  return `${origin.replace(/\/$/, "")}/bridge/telegram/${roomId}`;
}

async function writeBridge(roomId: string, bridge: RoomBridge): Promise<void> {
  await adminDb().doc(`rooms/${roomId}`).update({ bridge });
}

export async function getRoomBridgeFor(uid: string, roomId: string): Promise<PublicBridge> {
  const room = await loadOwnedRoom(uid, roomId);
  const bridge = asRoomBridge(room.data.bridge) ?? defaultBridge();
  return toPublicBridge(bridge, publicOrigin(), roomId);
}

/**
 * Save chat id, allow-list and optional bot token. Enable stays false until setRoomBridgeEnabled.
 * Passing a new token reseals credentials (and rotates the webhook secret).
 */
export async function configureRoomBridgeFor(uid: string, raw: unknown, now = Date.now()): Promise<PublicBridge> {
  const cleaned = cleanBridgeConfig(raw);
  if (!cleaned.ok) throw new HttpsError("invalid-argument", cleaned.error);
  const { roomId, botToken, chatId, allowlist, notifyApprovals, notifyQuestions } = cleaned.value;
  const room = await loadOwnedRoom(uid, roomId);
  if (isRoomArchived(room.data)) throw new HttpsError("failed-precondition", "Unarchive the room before configuring the bridge.");

  const key = crypto();
  if (!key) throw new HttpsError("failed-precondition", "Server crypto key is not configured (BOT_API_CRYPTO_KEY).");

  const previous = asRoomBridge(room.data.bridge) ?? defaultBridge();
  let hasToken = previous.hasToken;

  if (botToken) {
    const webhookSecret = newWebhookSecret();
    await putBridgeSecret(roomId, {
      ownerUid: uid,
      provider: "telegram",
      sealed: sealBridgePayload({ botToken, webhookSecret }, key, roomId),
      updatedAt: now,
    });
    hasToken = true;
  } else if (!hasToken) {
    throw new HttpsError("invalid-argument", "A bot token is required the first time you configure the bridge.");
  }

  const bridge: RoomBridge = {
    ...previous,
    enabled: previous.enabled && hasToken,
    provider: "telegram",
    chatId,
    hasToken,
    allowlist,
    notifyApprovals,
    notifyQuestions,
    // Keep the drop counter across reconfiguration.
    droppedCount: previous.droppedCount,
  };
  await writeBridge(roomId, bridge);

  // Best-effort: refresh Telegram webhook when we have a public URL and a token.
  if (hasToken) {
    const payload = await readBridgePayload(roomId, key);
    if (payload) {
      const url = webhookPath(roomId);
      await setTelegramWebhook(payload.botToken, url, payload.webhookSecret);
    }
  }

  return toPublicBridge(bridge, publicOrigin(), roomId);
}

export async function setRoomBridgeEnabledFor(uid: string, roomId: string, enabled: boolean): Promise<PublicBridge> {
  if (!safeRoomId(roomId)) throw new HttpsError("invalid-argument", "Unknown room.");
  const room = await loadOwnedRoom(uid, roomId);
  if (isRoomArchived(room.data) && enabled) {
    throw new HttpsError("failed-precondition", "Unarchive the room before enabling the bridge.");
  }
  const previous = asRoomBridge(room.data.bridge) ?? defaultBridge();
  if (enabled && (!previous.hasToken || !previous.chatId)) {
    throw new HttpsError("failed-precondition", "Configure a bot token and chat id before enabling the bridge.");
  }

  const bridge: RoomBridge = { ...previous, enabled: enabled && previous.hasToken };
  await writeBridge(roomId, bridge);

  const key = crypto();
  const payload = key ? await readBridgePayload(roomId, key) : null;
  if (payload) {
    if (bridge.enabled) {
      await setTelegramWebhook(payload.botToken, webhookPath(roomId), payload.webhookSecret);
    } else {
      await deleteTelegramWebhook(payload.botToken);
    }
  }

  return toPublicBridge(bridge, publicOrigin(), roomId);
}

export async function clearRoomBridgeFor(uid: string, roomId: string): Promise<PublicBridge> {
  if (!safeRoomId(roomId)) throw new HttpsError("invalid-argument", "Unknown room.");
  await loadOwnedRoom(uid, roomId);
  const key = crypto();
  if (key) {
    const existing = await getBridgeSecret(roomId);
    if (existing?.sealed) {
      try {
        const payload = openBridgePayload(existing.sealed, key, roomId);
        await deleteTelegramWebhook(payload.botToken);
      } catch {
        /* ignore — still wipe local state */
      }
    }
  }
  await deleteBridgeSecret(roomId);
  const bridge = defaultBridge();
  await writeBridge(roomId, bridge);
  return toPublicBridge(bridge, publicOrigin(), roomId);
}

/** Called when a room is archived or deleted: disable + drop sealed credentials on delete. */
export async function disableBridgeOnArchive(roomId: string): Promise<void> {
  if (!safeRoomId(roomId)) return;
  const snap = await adminDb().doc(`rooms/${roomId}`).get();
  const data = snap.data() as Record<string, unknown> | undefined;
  if (!snap.exists || !data) return;
  const bridge = asRoomBridge(data.bridge);
  if (!bridge) return;
  // Targeted field update only — never rewrite the whole bridge map from this snapshot.
  if (bridge.enabled) await setBridgeEnabledFalse(roomId);
  const key = crypto();
  const payload = key ? await readBridgePayload(roomId, key) : null;
  if (payload) await deleteTelegramWebhook(payload.botToken);
}

export async function deleteBridgeForRoom(roomId: string): Promise<void> {
  if (!safeRoomId(roomId)) return;
  const key = crypto();
  if (key) {
    const payload = await readBridgePayload(roomId, key);
    if (payload) await deleteTelegramWebhook(payload.botToken);
  }
  await deleteBridgeSecret(roomId);
}
