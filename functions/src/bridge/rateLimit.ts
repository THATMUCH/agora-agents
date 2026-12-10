/**
 * In-memory rate limits for bridge outbound and inbound. Soft protection;
 * resets with the instance. Pair with maxInstances on the HTTP handlers.
 *
 * Inbound is keyed per (room, telegram user id) so a non-allow-listed chatter
 * cannot starve allow-listed traffic.
 */

const WINDOW_MS = 60_000;
const MAX_OUT_PER_ROOM = 20;
const MAX_IN_PER_USER = 30;

const outHits = new Map<string, number[]>();
const inHits = new Map<string, number[]>();

function allow(map: Map<string, number[]>, key: string, max: number, now: number): boolean {
  if (!key) return false;
  const cutoff = now - WINDOW_MS;
  const recent = (map.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= max) {
    map.set(key, recent);
    return false;
  }
  recent.push(now);
  map.set(key, recent);
  return true;
}

export function allowBridgeOutbound(roomId: string, now = Date.now()): boolean {
  return allow(outHits, roomId, MAX_OUT_PER_ROOM, now);
}

/** Per allow-listed Telegram user inside a room. */
export function allowBridgeInbound(roomId: string, userId: string, now = Date.now()): boolean {
  return allow(inHits, `${roomId}:${userId}`, MAX_IN_PER_USER, now);
}

/** Test helper. */
export function resetBridgeRateLimits(): void {
  outHits.clear();
  inHits.clear();
}
