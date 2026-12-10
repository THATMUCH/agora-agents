/**
 * Room ↔ Telegram bridge configuration (public fields only).
 * Bot tokens and webhook secrets live in bridge_secrets/{roomId}, never here.
 */

export const BRIDGE_PROVIDERS = ["telegram"] as const;
export type BridgeProvider = (typeof BRIDGE_PROVIDERS)[number];

/** Public bridge state stored on rooms/{roomId}.bridge. Off by default. */
export interface RoomBridge {
  enabled: boolean;
  provider: BridgeProvider;
  /** Destination chat id (not a secret). */
  chatId: string;
  /** True when a sealed bot token exists server-side. Never the token. */
  hasToken: boolean;
  /** Telegram user ids allowed to post inbound. Empty = drop everyone. */
  allowlist: string[];
  /** Count of inbound messages dropped for failing the allow-list. */
  droppedCount: number;
  notifyApprovals: boolean;
  notifyQuestions: boolean;
}

export type PublicBridge = RoomBridge & {
  /** Webhook URL for Telegram setWebhook (empty when unknown). */
  webhookUrl: string;
};

const TELEGRAM_USER_ID = /^\d{1,20}$/;
const TELEGRAM_CHAT_ID = /^-?\d{1,20}$/;
const MAX_ALLOWLIST = 50;

export function defaultBridge(): RoomBridge {
  return {
    enabled: false,
    provider: "telegram",
    chatId: "",
    hasToken: false,
    allowlist: [],
    droppedCount: 0,
    notifyApprovals: true,
    notifyQuestions: true,
  };
}

export function asRoomBridge(raw: unknown): RoomBridge | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.provider !== "telegram") return null;
  if (typeof o.enabled !== "boolean" || typeof o.hasToken !== "boolean") return null;
  if (typeof o.chatId !== "string" || typeof o.droppedCount !== "number") return null;
  if (typeof o.notifyApprovals !== "boolean" || typeof o.notifyQuestions !== "boolean") return null;
  if (!Array.isArray(o.allowlist) || !o.allowlist.every((id) => typeof id === "string")) return null;
  return {
    enabled: o.enabled,
    provider: "telegram",
    chatId: o.chatId,
    hasToken: o.hasToken,
    allowlist: o.allowlist.filter((id): id is string => typeof id === "string"),
    droppedCount: Math.max(0, Math.floor(o.droppedCount)),
    notifyApprovals: o.notifyApprovals,
    notifyQuestions: o.notifyQuestions,
  };
}

export function toPublicBridge(bridge: RoomBridge, origin = "", roomId = ""): PublicBridge {
  return {
    ...bridge,
    allowlist: [...bridge.allowlist],
    webhookUrl: origin && bridge.hasToken && roomId ? `${origin.replace(/\/$/, "")}/bridge/telegram/${roomId}` : "",
  };
}

export type CleanFail = { ok: false; error: string };
export type CleanOk<T> = { ok: true; value: T };

/** Parse and validate owner input for configureRoomBridge. */
export function cleanBridgeConfig(raw: unknown): CleanOk<{
  roomId: string;
  botToken?: string;
  chatId: string;
  allowlist: string[];
  notifyApprovals: boolean;
  notifyQuestions: boolean;
}> | CleanFail {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid bridge configuration." };
  const o = raw as Record<string, unknown>;
  const roomId = typeof o.roomId === "string" ? o.roomId.trim() : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,120}$/.test(roomId)) return { ok: false, error: "Unknown room." };

  const chatId = typeof o.chatId === "string" ? o.chatId.trim() : "";
  if (!TELEGRAM_CHAT_ID.test(chatId)) return { ok: false, error: "Chat id must be a Telegram chat number." };

  let botToken: string | undefined;
  if (o.botToken !== undefined && o.botToken !== null && o.botToken !== "") {
    if (typeof o.botToken !== "string") return { ok: false, error: "Invalid bot token." };
    const token = o.botToken.trim();
    // Telegram bot tokens look like 123456:ABC… — keep the check loose; never log the value.
    if (token.length < 20 || token.length > 200 || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
      return { ok: false, error: "Invalid bot token." };
    }
    botToken = token;
  }

  const allowlistRaw = Array.isArray(o.allowlist) ? o.allowlist : [];
  if (allowlistRaw.length > MAX_ALLOWLIST) return { ok: false, error: `Allow-list is limited to ${MAX_ALLOWLIST} users.` };
  const allowlist: string[] = [];
  const seen = new Set<string>();
  for (const entry of allowlistRaw) {
    const id = typeof entry === "string" ? entry.trim() : typeof entry === "number" ? String(entry) : "";
    if (!TELEGRAM_USER_ID.test(id)) return { ok: false, error: "Allow-list entries must be Telegram user ids (digits)." };
    if (seen.has(id)) continue;
    seen.add(id);
    allowlist.push(id);
  }

  return {
    ok: true,
    value: {
      roomId,
      ...(botToken ? { botToken } : {}),
      chatId,
      allowlist,
      notifyApprovals: o.notifyApprovals !== false,
      notifyQuestions: o.notifyQuestions !== false,
    },
  };
}

/** True when this Telegram user id is on the allow-list. */
export function isAllowlisted(allowlist: readonly string[], userId: string | number | undefined | null): boolean {
  if (userId === undefined || userId === null) return false;
  const id = String(userId).trim();
  if (!TELEGRAM_USER_ID.test(id)) return false;
  return allowlist.includes(id);
}

/** Room field must stay server-only: never returned with secrets, never written by the client. */
export function bridgeFieldEqual(before: unknown, after: unknown): boolean {
  return JSON.stringify(before ?? null) === JSON.stringify(after ?? null);
}
