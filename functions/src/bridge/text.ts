/**
 * Inbound bridge text is untrusted. Same secret / length rules as outgoing bot
 * posts, plus stripping of dangerous control and bidi characters before storage.
 * Newlines, tabs, and ZWJ (emoji sequences) are kept.
 */
import { containsSecret, MAX_POST_CHARS } from "../guards.js";

/** Control, format, private-use, unassigned, and default-ignorable code points. */
const DANGEROUS = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]/u;

/**
 * True for characters that must not reach the room (bidi overrides, NUL, etc.).
 * Keeps LF, TAB, and ZWJ so multi-line messages and composed emoji stay intact.
 */
export function isDangerousChar(ch: string): boolean {
  if (ch === "\n" || ch === "\t" || ch === "\u200D") return false;
  return DANGEROUS.test(ch);
}

/** Strip dangerous characters; normalize CRLF / CR to LF. */
export function stripDangerousChars(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let out = "";
  for (const ch of normalized) {
    if (!isDangerousChar(ch)) out += ch;
  }
  return out;
}

export type InboundChecked = { ok: true; text: string } | { ok: false; reason: "empty" | "too_long" | "secret" };

/**
 * Normalize inbound chat text: trim, drop dangerous characters, refuse secrets and overlong text.
 * Does not throw; reasons stay coarse so callers do not leak content into logs.
 */
export function checkInboundText(raw: unknown): InboundChecked {
  if (typeof raw !== "string") return { ok: false, reason: "empty" };
  const stripped = stripDangerousChars(raw).trim();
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
    return stripDangerousChars(from.first_name).trim().slice(0, 64) || `id:${from.id ?? "?"}`;
  }
  return typeof from.id === "number" ? `id:${from.id}` : "unknown";
}
