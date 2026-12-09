/**
 * In-memory rate limit for the public room-share GET.
 * Soft protection; resets with the instance. Same empty answer as an unknown token when denied.
 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;

const hits = new Map<string, number[]>();

/** Returns true when the request is allowed. Key is typically an IP (or "unknown"). */
export function allowShareRead(key: string, now = Date.now()): boolean {
  const id = key.trim() || "unknown";
  const cutoff = now - WINDOW_MS;
  const recent = (hits.get(id) ?? []).filter((t) => t > cutoff);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(id, recent);
    return false;
  }
  recent.push(now);
  hits.set(id, recent);
  return true;
}

/** Test helper: clear all counters. */
export function resetShareReadLimit(): void {
  hits.clear();
}
