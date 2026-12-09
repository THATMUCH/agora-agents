/**
 * In-memory rate limits for bridge outbound and inbound. Soft protection;
 * resets with the instance. Pair with maxInstances on the HTTP handlers.
 */

const WINDOW_MS = 60_000;
const MAX_OUT_PER_ROOM = 20;
const MAX_IN_PER_ROOM = 30;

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

export function allowBridgeInbound(roomId: string, now = Date.now()): boolean {
  return allow(inHits, roomId, MAX_IN_PER_ROOM, now);
}

/** Test helper. */
export function resetBridgeRateLimits(): void {
  outHits.clear();
  inHits.clear();
}
