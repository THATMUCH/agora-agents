/**
 * Coarse gate before a room is created or a new bot is admitted.
 *
 * Origin: the approach is adapted from free4chat's pre-admission throttle
 * (app/src/common/admissionLimit.ts, https://github.com/i365dev/free4chat,
 * MIT, Copyright (c) 2021 Dawei Ma). This file is a new implementation for
 * Agora's hosted Firestore backend and its local SQLite backend. It does not
 * include that project's source.
 *
 * An optional fast checker is authoritative when it returns. If it is missing
 * or throws, a counter in the app database is used. If neither is configured,
 * the attempt is allowed so a missing checker is not an outage. A successful
 * admission does not push the window forward.
 */

export type AdmissionKind = "room" | "bot";

export interface AdmissionWindow {
  used: number;
  openedAt: number;
}

export interface AdmissionStep {
  admit: boolean;
  used: number;
  openedAt: number;
}

/** Optional fast checker. A throw means the checker itself failed. */
export interface AdmissionChecker {
  take(bucket: string): Promise<boolean>;
}

/**
 * Fallback counter. `decide` sees the stored window (null when none is open).
 * The boolean is whether this attempt may proceed.
 */
export interface AdmissionLedger {
  apply(bucket: string, decide: (current: AdmissionWindow | null) => AdmissionStep): Promise<boolean>;
}

export interface AdmissionRequest {
  checker?: AdmissionChecker;
  ledger?: AdmissionLedger;
  /** Operation class plus caller. Not a room id the caller chose. */
  bucket: string;
  budget: number;
  windowMs: number;
  now: number;
}

/**
 * Next counter state for one attempt.
 * A window that has elapsed, or a clock that moved backwards, starts over at one.
 * A full window stays as it is and is refused, so a refusal does not move the end.
 */
export function advanceAdmission(current: AdmissionWindow | null, now: number, windowMs: number, budget: number): AdmissionStep {
  const stale = current === null || now < current.openedAt || now - current.openedAt >= windowMs;
  if (stale) return { admit: true, used: 1, openedAt: now };
  if (current.used >= budget) return { admit: false, used: current.used, openedAt: current.openedAt };
  return { admit: true, used: current.used + 1, openedAt: current.openedAt };
}

function budgetIsUsable(budget: number, windowMs: number, now: number): boolean {
  return Number.isInteger(budget) && budget >= 1 && Number.isFinite(windowMs) && windowMs >= 1 && Number.isFinite(now);
}

/** Whether this caller may be admitted right now. */
export async function allowRoomAdmission(input: AdmissionRequest): Promise<boolean> {
  if (!input.bucket) return false;
  if (input.checker) {
    try {
      return await input.checker.take(input.bucket);
    } catch {
      // A broken checker must not lock the room. Fall through to the counter.
    }
  }
  if (!input.ledger) return true;
  if (!budgetIsUsable(input.budget, input.windowMs, input.now)) return false;
  return input.ledger.apply(input.bucket, (current) => advanceAdmission(current, input.now, input.windowMs, input.budget));
}
