/**
 * Inbound Telegram webhook handling.
 * Verifies secret_token, enforces the allow-list (drop + count), sanitizes text,
 * and posts as a labelled human message. Never resolves approvals or runs commands.
 */
import { adminDb } from "../admin.js";
import { botCryptoKey, readBotCryptoSecret } from "../botSecrets.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { asRoomBridge, isAllowlisted } from "./model.js";
import { allowBridgeInbound } from "./rateLimit.js";
import { readBridgePayload } from "./secrets.js";
import { checkInboundText, externalLabel } from "./text.js";
import { parseTelegramUpdate, verifyTelegramSecret, type TelegramUpdate } from "./telegram.js";

const DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;

export type InboundStatus = 200 | 401 | 204 | 429;

export interface InboundDeps {
  cryptoKey?: string;
  now?: () => number;
  /** Injectable for tests: receive the message that would be written. */
  postMessage?: (roomId: string, data: Record<string, unknown>) => Promise<void>;
  bumpDropped?: (roomId: string, bridge: Record<string, unknown>) => Promise<void>;
  seenDelivery?: (roomId: string, updateId: string, now: number) => Promise<boolean>;
  loadRoom?: (roomId: string) => Promise<Record<string, unknown> | null>;
  loadPayload?: (roomId: string, cryptoKey: string) => Promise<{ botToken: string; webhookSecret: string } | null>;
}

async function defaultSeen(roomId: string, updateId: string, now: number): Promise<boolean> {
  const path = `bridge_deliveries/${roomId}_${updateId}`;
  const ref = adminDb().doc(path);
  const existing = await ref.get();
  if (existing.exists) {
    const exp = (existing.data() as { expiresAt?: number } | undefined)?.expiresAt;
    if (typeof exp === "number" && exp > now) return true;
  }
  await ref.set({ roomId, updateId, expiresAt: now + DELIVERY_TTL_MS });
  return false;
}

async function defaultBumpDropped(roomId: string, bridge: Record<string, unknown>): Promise<void> {
  const count = typeof bridge.droppedCount === "number" ? bridge.droppedCount : 0;
  await adminDb().doc(`rooms/${roomId}`).update({
    bridge: { ...bridge, droppedCount: count + 1 },
  });
}

async function defaultPost(roomId: string, data: Record<string, unknown>): Promise<void> {
  await adminDb().collection(`rooms/${roomId}/messages`).add(data);
}

/**
 * Process one Telegram webhook body for a room.
 * Opaque 401 on auth failure. 204 when dropped (allow-list / empty / hostile).
 * 200 when a message was accepted (or a duplicate update).
 */
export async function acceptTelegramInbound(
  roomId: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
  deps: InboundDeps = {},
): Promise<InboundStatus> {
  const now = deps.now?.() ?? Date.now();
  const cryptoKey = deps.cryptoKey ?? (readBotCryptoSecret() || botCryptoKey());
  const loadRoom = deps.loadRoom ?? (async (id) => {
    const snap = await adminDb().doc(`rooms/${id}`).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  });
  const loadPayload = deps.loadPayload ?? readBridgePayload;
  const postMessage = deps.postMessage ?? defaultPost;
  const bumpDropped = deps.bumpDropped ?? defaultBumpDropped;
  const seenDelivery = deps.seenDelivery ?? defaultSeen;

  if (!roomId || !rawBody) return 401;

  const room = await loadRoom(roomId);
  if (!room || isRoomArchived(room)) return 401;
  const bridge = asRoomBridge(room.bridge);
  if (!bridge?.enabled || !bridge.hasToken) return 401;

  const payload = await loadPayload(roomId, cryptoKey);
  if (!payload) return 401;

  if (!verifyTelegramSecret(headers, payload.webhookSecret).ok) return 401;

  const update = parseTelegramUpdate(rawBody);
  if (!update) return 401;

  const updateId = typeof update.update_id === "number" ? String(update.update_id) : "";
  if (!updateId) return 401;
  if (await seenDelivery(roomId, updateId, now)) return 200;

  if (!allowBridgeInbound(roomId, now)) return 429;

  const message = update.message;
  // Non-text updates (stickers, edits, bots talking to themselves) are ignored quietly.
  if (!message || message.from?.is_bot) return 204;

  const fromId = message.from?.id;
  if (!isAllowlisted(bridge.allowlist, fromId)) {
    await bumpDropped(roomId, { ...bridge });
    return 204;
  }

  // Only accept messages that target the configured chat.
  if (String(message.chat?.id ?? "") !== bridge.chatId) return 204;

  const checked = checkInboundText(message.text);
  if (!checked.ok) return 204;

  const label = externalLabel(message.from);
  await postMessage(roomId, {
    authorId: "human",
    kind: "text",
    text: `[Telegram · ${label}] ${checked.text}`,
    ts: now,
    // Marker so a future outbound chat mirror can skip echoing bridge traffic (loop guard).
    bridgeSource: { provider: "telegram", externalUserId: String(fromId), updateId },
  });
  return 200;
}

/** Extract room id from `/bridge/telegram/{roomId}` (or trailing segment). */
export function roomIdFromBridgePath(path: string): string {
  const parts = path.split("?")[0].split("/").filter(Boolean);
  const idx = parts.indexOf("telegram");
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return parts[parts.length - 1] ?? "";
}

/** Exported for unit tests that need a typed update fixture. */
export type { TelegramUpdate };
