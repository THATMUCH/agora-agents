/**
 * In-memory rate limit for the public room-share GET.
 * Soft protection; resets with the instance. Same empty answer as an unknown token when denied.
 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
/** Cap distinct keys so forged client IPs cannot grow the map without bound. */
const MAX_KEYS = 10_000;

const hits = new Map<string, number[]>();

function sweepExpired(now: number): void {
  for (const [key, times] of hits) {
    const recent = times.filter((t) => t > now - WINDOW_MS);
    if (recent.length === 0) hits.delete(key);
    else if (recent.length !== times.length) hits.set(key, recent);
  }
}

function evictOldest(excess: number): void {
  if (excess <= 0) return;
  const ranked = [...hits.entries()].sort((a, b) => (a[1][0] ?? 0) - (b[1][0] ?? 0));
  for (let i = 0; i < excess && i < ranked.length; i++) hits.delete(ranked[i]![0]);
}

/** Returns true when the request is allowed. Key is typically a trusted client IP. */
export function allowShareRead(key: string, now = Date.now()): boolean {
  const id = (key.trim() || "unknown").slice(0, 64);
  const cutoff = now - WINDOW_MS;
  let recent = (hits.get(id) ?? []).filter((t) => t > cutoff);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(id, recent);
    return false;
  }
  recent = [...recent, now];
  hits.set(id, recent);
  if (hits.size > MAX_KEYS) {
    sweepExpired(now);
    if (hits.size > MAX_KEYS) evictOldest(hits.size - MAX_KEYS);
  }
  return true;
}

/**
 * Client IP for rate limiting. Prefer the platform-provided `ip` (Cloud Functions /
 * Cloud Run). If only `X-Forwarded-For` is present, use the *last* hop — proxies
 * append; the leftmost value is client-controlled and must not key the limiter.
 */
export function shareClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  if (typeof req.ip === "string" && req.ip.trim()) return req.ip.trim().slice(0, 64);
  const forwarded = req.headers?.["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
  if (typeof raw === "string" && raw.trim()) {
    const parts = raw.split(",");
    const last = parts[parts.length - 1]?.trim() ?? "";
    if (last) return last.slice(0, 64);
  }
  return "unknown";
}

/** Test helper: clear all counters. */
export function resetShareReadLimit(): void {
  hits.clear();
}

/** Test helper: current distinct keys (after optional sweep). */
export function shareReadLimitKeyCount(): number {
  return hits.size;
}
