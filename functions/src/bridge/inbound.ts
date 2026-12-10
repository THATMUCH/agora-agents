/**
 * Inbound Telegram webhook handling.
 * Verifies secret_token, enforces the allow-list (drop + count), sanitizes text,
 * and posts as a labelled human message. Never resolves approvals or runs commands.
 *
 * Order matters for safety: allow-list before rate limit and before recording the
 * delivery id. A 429 must not mark update_id as seen (Telegram retries must still work).
 */
import { adminDb } from "../admin.js";
import { botCryptoKey, readBotCryptoSecret } from "../botSecrets.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { safeRoomId } from "../sharedBoard.js";
import { bumpDroppedCount } from "./counters.js";
import { claimBridgeDelivery, releaseBridgeDelivery } from "./deliveries.js";
import { asRoomBridge, isAllowlisted } from "./model.js";
import { allowBridgeInbound } from "./rateLimit.js";
import { readBridgePayload } from "./secrets.js";
import { checkInboundText, externalLabel } from "./text.js";
import {
  hasTelegramSecretHeader,
  parseTelegramUpdate,
  verifyTelegramSecret,
  type TelegramUpdate,
} from "./telegram.js";

export type InboundStatus = 200 | 401 | 204 | 429 | 500;

export interface InboundDeps {
  cryptoKey?: string;
  now?: () => number;
  /** Injectable for tests: receive the message that would be written. */
  postMessage?: (roomId: string, data: Record<string, unknown>) => Promise<void>;
  bumpDropped?: (roomId: string) => Promise<void>;
  /** Atomic create-if-absent. Called only after the update is handled (or deliberately dropped). */
  claimDelivery?: (roomId: string, updateId: string, now: number) => Promise<"new" | "duplicate">;
  /** Undo a claim when the message write fails so Telegram can retry. */
  releaseDelivery?: (roomId: string, updateId: string) => Promise<void>;
  loadRoom?: (roomId: string) => Promise<Record<string, unknown> | null>;
  loadPayload?: (roomId: string, cryptoKey: string) => Promise<{ botToken: string; webhookSecret: string } | null>;
}

async function defaultPost(roomId: string, data: Record<string, unknown>): Promise<void> {
  await adminDb().collection(`rooms/${roomId}/messages`).add(data);
}

/**
 * Fields written for an allow-listed inbound Telegram message.
 * Intentionally omits `authorUid`: bridge traffic is not a signed-in member and
 * must not become an approval requester when member routing lands (#139).
 */
export function bridgeInboundMessage(input: {
  text: string;
  label: string;
  externalUserId: string;
  updateId: string;
  ts: number;
}): Record<string, unknown> {
  return {
    authorId: "human",
    kind: "text",
    // Plain-text prefix is display-only and can be imitated in the body; identity is in bridgeSource.
    text: `[Telegram · ${input.label}] ${input.text}`,
    ts: input.ts,
    bridgeSource: { provider: "telegram", externalUserId: input.externalUserId, updateId: input.updateId },
  };
}

/**
 * Process one Telegram webhook body for a room.
 * Opaque 401 on auth failure. 204 when dropped (allow-list / empty / hostile).
 * 200 when a message was accepted (or a duplicate update).
 * 429 when an allow-listed user is rate-limited (update_id is NOT recorded).
 * 500 when the message write fails after claim (claim is released so Telegram can retry).
 */
export async function acceptTelegramInbound(
  roomId: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
  deps: InboundDeps = {},
): Promise<InboundStatus> {
  const now = deps.now?.() ?? Date.now();
  // Refuse path traversal / junk before any document read (avoids 500 from local checkPath).
  if (!safeRoomId(roomId) || !rawBody) return 401;
  // Missing secret header → reject before room load / decrypt (most junk traffic).
  if (!hasTelegramSecretHeader(headers)) return 401;

  const cryptoKey = deps.cryptoKey ?? (readBotCryptoSecret() || botCryptoKey());
  const loadRoom =
    deps.loadRoom ??
    (async (id) => {
      const snap = await adminDb().doc(`rooms/${id}`).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    });
  const loadPayload = deps.loadPayload ?? readBridgePayload;
  const postMessage = deps.postMessage ?? defaultPost;
  const bumpDropped = deps.bumpDropped ?? bumpDroppedCount;
  const claimDelivery = deps.claimDelivery ?? claimBridgeDelivery;
  const releaseDelivery = deps.releaseDelivery ?? releaseBridgeDelivery;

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
  if (!/^\d{1,20}$/.test(updateId)) return 401;

  const message = update.message;
  // Non-text updates (stickers, bots talking to themselves) are ignored and marked handled.
  if (!message || message.from?.is_bot) {
    await claimDelivery(roomId, updateId, now);
    return 204;
  }

  const fromId = message.from?.id;
  const userKey = fromId === undefined || fromId === null ? "" : String(fromId);

  // Allow-list before rate limit and before recording the delivery id.
  if (!isAllowlisted(bridge.allowlist, fromId)) {
    await bumpDropped(roomId);
    await claimDelivery(roomId, updateId, now);
    return 204;
  }

  // Only accept messages that target the configured chat.
  if (String(message.chat?.id ?? "") !== bridge.chatId) {
    await claimDelivery(roomId, updateId, now);
    return 204;
  }

  const checked = checkInboundText(message.text);
  if (!checked.ok) {
    await claimDelivery(roomId, updateId, now);
    return 204;
  }

  // Per-user rate limit for allow-listed senders only. Do not claim on 429 so Telegram can retry.
  if (!allowBridgeInbound(roomId, userKey, now)) return 429;

  const claimed = await claimDelivery(roomId, updateId, now);
  if (claimed === "duplicate") return 200;

  const label = externalLabel(message.from);
  try {
    await postMessage(
      roomId,
      bridgeInboundMessage({
        text: checked.text,
        label,
        externalUserId: userKey,
        updateId,
        ts: now,
      }),
    );
  } catch {
    await releaseDelivery(roomId, updateId).catch(() => {});
    return 500;
  }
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
