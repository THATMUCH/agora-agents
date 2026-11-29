/**
 * Ported from Zooid `packages/cli/src/daemon/trigger-scheduler.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: croner parses the expression, and the next run is computed
 * from an injected clock so a closed app does not need a live timer to be tested.
 */
import { Cron } from "croner";

export const DEFAULT_SCHEDULE_TTL_MS = 15 * 60 * 1000;

/** Throws when `expr` is not a cron pattern croner can parse. */
export function validateCron(expr: string, timezone = "UTC"): void {
  const job = new Cron(expr, { paused: true, timezone });
  try {
    // Construction accepts a bad timezone; asking for a run is what rejects it.
    if (!job.nextRun(new Date(0))) throw new Error("no upcoming run");
  } finally {
    job.stop();
  }
}

/** The first occurrence strictly after `afterMs`, in UTC milliseconds. */
export function nextRunAfter(expr: string, afterMs: number, timezone = "UTC"): number {
  const job = new Cron(expr, { paused: true, timezone });
  try {
    const next = job.nextRun(new Date(afterMs));
    if (!next) throw new Error("no upcoming run");
    return next.getTime();
  } finally {
    job.stop();
  }
}

/**
 * `wait` until nextRunAt, `fire` if the clock is still inside the ttl,
 * `skip` when the app was closed longer than the ttl (one missed slot, not a burst).
 */
export function scheduleAction(nextRunAt: number, now: number, ttlMs: number): "wait" | "fire" | "skip" {
  if (!Number.isFinite(nextRunAt) || !Number.isFinite(now)) return "skip";
  if (now < nextRunAt) return "wait";
  if (ttlMs >= 0 && now - nextRunAt > ttlMs) return "skip";
  return "fire";
}
