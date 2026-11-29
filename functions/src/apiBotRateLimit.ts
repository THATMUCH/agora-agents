/**
 * Basic in-memory rate limit for listApiModels (per uid).
 * Soft protection against key-probing / model-list spam; resets with the instance.
 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

const hits = new Map<string, number[]>();

/** Returns true when the call is allowed. */
export function allowListApiModels(uid: string, now = Date.now()): boolean {
  if (!uid) return false;
  const cutoff = now - WINDOW_MS;
  const recent = (hits.get(uid) ?? []).filter((t) => t > cutoff);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(uid, recent);
    return false;
  }
  recent.push(now);
  hits.set(uid, recent);
  return true;
}

/** Test helper: clear all counters. */
export function resetListApiModelsLimit(): void {
  hits.clear();
}
