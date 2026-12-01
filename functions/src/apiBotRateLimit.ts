/**
 * In-memory rate limit for API-bot callables that hit a provider with a key
 * (listModels, createApiBot, updateApiBotKey). Soft protection against key-probing;
 * resets with the instance. Pair with maxInstances on the callable (issue #94).
 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

const hits = new Map<string, number[]>();

/** Returns true when the call is allowed. */
export function allowApiBotKeyOp(uid: string, now = Date.now()): boolean {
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

/** @deprecated Prefer allowApiBotKeyOp; same limit, kept for existing imports. */
export const allowListApiModels = allowApiBotKeyOp;

/** Test helper: clear all counters. */
export function resetListApiModelsLimit(): void {
  hits.clear();
}

/** Alias for tests / call sites that name the broader op. */
export const resetApiBotKeyOpLimit = resetListApiModelsLimit;
