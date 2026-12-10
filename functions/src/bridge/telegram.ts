/**
 * Minimal Telegram Bot API helpers. Fixed hostname only (no user-controlled URLs).
 * Tokens are never logged.
 */
import { timingSafeEqual } from "node:crypto";

const API = "https://api.telegram.org";
const HEADER = "x-telegram-bot-api-secret-token";

export type TelegramResult = { ok: true } | { ok: false; status?: number };

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(left, Buffer.alloc(left.length));
    return false;
  }
  return timingSafeEqual(left, right);
}

/** Read the Telegram secret-token header (any casing). */
export function telegramSecretHeader(headers: Record<string, string | string[] | undefined>): string {
  const raw = headers[HEADER] ?? headers["X-Telegram-Bot-Api-Secret-Token"];
  const got = Array.isArray(raw) ? raw[0] : raw;
  return typeof got === "string" ? got : "";
}

/**
 * True when the secret header is present and non-empty.
 * Used to reject junk traffic before any Firestore read or decrypt.
 */
export function hasTelegramSecretHeader(headers: Record<string, string | string[] | undefined>): boolean {
  return telegramSecretHeader(headers).length > 0;
}

/**
 * Verify the secret_token Telegram sends on each webhook delivery.
 * Missing or wrong → opaque failure (same shape as routine webhooks).
 */
export function verifyTelegramSecret(
  headers: Record<string, string | string[] | undefined>,
  expected: string,
): { ok: true } | { ok: false } {
  if (!expected) return { ok: false };
  const got = telegramSecretHeader(headers);
  if (!got) return { ok: false };
  return safeEqual(got, expected) ? { ok: true } : { ok: false };
}

async function call(botToken: string, method: string, body: Record<string, unknown>): Promise<TelegramResult> {
  try {
    const res = await fetch(`${API}/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const json = (await res.json()) as { ok?: boolean };
    return json.ok === true ? { ok: true } : { ok: false, status: res.status };
  } catch {
    return { ok: false };
  }
}

export function sendTelegramMessage(botToken: string, chatId: string, text: string): Promise<TelegramResult> {
  return call(botToken, "sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 4000),
    disable_web_page_preview: true,
  });
}

/** Register the Agora webhook. Local 127.0.0.1 URLs are skipped (Telegram refuses them). */
export async function setTelegramWebhook(botToken: string, url: string, secretToken: string): Promise<TelegramResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== "https:" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    return { ok: false };
  }
  if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
    // Outbound still works; inbound needs a public tunnel (see docs/BRIDGE.md).
    return { ok: true };
  }
  return call(botToken, "setWebhook", {
    url,
    secret_token: secretToken,
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
}

export function deleteTelegramWebhook(botToken: string): Promise<TelegramResult> {
  return call(botToken, "deleteWebhook", { drop_pending_updates: true });
}

export interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: { id?: number; type?: string };
    from?: { id?: number; username?: string; first_name?: string; is_bot?: boolean };
  };
}

export function parseTelegramUpdate(raw: string): TelegramUpdate | null {
  try {
    const data = JSON.parse(raw) as TelegramUpdate;
    if (!data || typeof data !== "object") return null;
    return data;
  } catch {
    return null;
  }
}
