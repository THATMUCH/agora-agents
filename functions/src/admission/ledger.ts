import { createHash } from "node:crypto";
import type { AdmissionLedger, AdmissionStep, AdmissionWindow } from "./limit.js";

export interface CounterDoc {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface CounterRef {
  path: string;
  get(): Promise<CounterDoc>;
}

export interface CounterTx {
  get(ref: CounterRef): Promise<CounterDoc>;
  set(ref: CounterRef, data: Record<string, unknown>): unknown;
}

/** The small slice of Firestore (and of the local document database) the counter needs. */
export interface CounterDb {
  doc(path: string): CounterRef;
  runTransaction<T>(fn: (tx: CounterTx) => Promise<T>): Promise<T>;
}

/** Stored window, null when the document is absent, or "invalid" when the fields are unusable. */
export function readWindow(data: Record<string, unknown> | undefined): AdmissionWindow | null | "invalid" {
  if (!data) return null;
  const { used, openedAt } = data;
  if (typeof used !== "number" || typeof openedAt !== "number" || !Number.isFinite(used) || !Number.isFinite(openedAt)) return "invalid";
  return { used, openedAt };
}

/** Document path for a bucket. The id is a hash so the caller's key cannot change the path shape. */
export function counterPath(bucket: string): string {
  const id = createHash("sha256").update(bucket).digest("hex");
  return `admission_counters/${id}`;
}

/**
 * Counter kept in one document per bucket. A refused attempt does not write,
 * so it cannot slide the window. A document whose fields are unusable is
 * treated as an empty window and replaced by the next admission.
 */
export function documentLedger(db: CounterDb): AdmissionLedger {
  return {
    async apply(bucket, decide) {
      const ref = db.doc(counterPath(bucket));
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const parsed = snap.exists ? readWindow(snap.data()) : null;
        const next: AdmissionStep = decide(parsed === "invalid" ? null : parsed);
        if (next.admit) tx.set(ref, { used: next.used, openedAt: next.openedAt, bucket });
        return next.admit;
      });
    },
  };
}
