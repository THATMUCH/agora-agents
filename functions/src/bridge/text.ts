/**
 * Inbound bridge text is untrusted. Same secret / length rules as outgoing bot
 * posts, plus stripping of control and bidi characters before storage.
 */
import { containsSecret, MAX_POST_CHARS } from "../guards.js";

/** Control, format, private-use, unassigned, and default-ignorable code points. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu;

export type InboundChecked = { ok: true; text: string } | { ok: false; reason: "empty" | "too_long" | "secret" };

/**
 * Normalize inbound chat text: trim, drop hidden characters, refuse secrets and overlong text.
 * Does not throw; reasons stay coarse so callers do not leak content into logs.
 */
export function checkInboundText(raw: unknown): InboundChecked {
  if (typeof raw !== "string") return { ok: false, reason: "empty" };
  const stripped = raw.replace(HIDDEN, "").replace(/\r\n/g, "\n").trim();
  if (!stripped) return { ok: false, reason: "empty" };
  if (stripped.length > MAX_POST_CHARS) return { ok: false, reason: "too_long" };
  if (containsSecret(stripped)) return { ok: false, reason: "secret" };
  return { ok: true, text: stripped };
}

/** Short label for an external Telegram identity (never a secret). */
export function externalLabel(from: { id?: number; username?: string; first_name?: string } | undefined): string {
  if (!from) return "unknown";
  if (typeof from.username === "string" && from.username.trim()) return `@${from.username.trim().slice(0, 64)}`;
  if (typeof from.first_name === "string" && from.first_name.trim()) {
    return from.first_name.replace(HIDDEN, "").trim().slice(0, 64) || `id:${from.id ?? "?"}`;
  }
  return typeof from.id === "number" ? `id:${from.id}` : "unknown";
}
