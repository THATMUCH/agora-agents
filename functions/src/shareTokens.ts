/**
 * Unguessable share tokens for read-only room links.
 * Plaintext is shown once on enable/rotate; only the SHA-256 hash is stored.
 */
import { createHash, randomBytes } from "node:crypto";

export const SHARE_TOKEN_PREFIX = "shr_";
/** `shr_` + 48 hex chars (same density as launcher / bot tokens). */
export const SHARE_TOKEN_RE = /^shr_[0-9a-f]{48}$/;

export const hashShareToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Fresh share token. Never log or persist the plaintext. */
export function newShareToken(): string {
  return `${SHARE_TOKEN_PREFIX}${randomBytes(24).toString("hex")}`;
}

export function isShareToken(raw: unknown): raw is string {
  return typeof raw === "string" && SHARE_TOKEN_RE.test(raw);
}
