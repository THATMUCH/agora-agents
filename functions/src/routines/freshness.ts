/**
 * Ported from Zooid `packages/transport-matrix/src/trigger-freshness.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: the stamp is `agora.routine` on the message content.
 * A routine firing expires; a human message has no stamp and never does.
 * A stamp we cannot read is kept — dropping it would be worse than handling it.
 */
export const ROUTINE_STAMP = "agora.routine";

export function isExpiredTrigger(evt: { content?: Record<string, unknown> }, now: number): boolean {
  const stamp = evt.content?.[ROUTINE_STAMP];
  if (!stamp || typeof stamp !== "object") return false;
  const { fired_at: firedAt, ttl_ms: ttlMs } = stamp as { fired_at?: unknown; ttl_ms?: unknown };
  if (typeof firedAt !== "number" || typeof ttlMs !== "number") return false;
  return now - firedAt > ttlMs;
}
