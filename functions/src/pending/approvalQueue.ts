/**
 * In-process queue correlating a bot's approval request with a human decision.
 *
 * Portions derived from Zooid packages/core/src/approval-correlator.ts
 * https://github.com/zooid-ai/zooid
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: Zod-validated requests, a fixed approve/reject choice,
 * default-deny on timeout, and resolution only by an authenticated human
 * member of the room. A bot cannot approve its own request.
 */

import {
  type Actor,
  type ApprovalDecision,
  type ApprovalRecord,
  type BuiltApproval,
  type Fail,
  MAX_PENDING_PER_SESSION,
  MAX_PENDING_TIMEOUT_MS,
  MIN_PENDING_TIMEOUT_MS,
  DEFAULT_PENDING_TIMEOUT_MS,
  type ParsedApprovalDecision,
  type SettleHit,
  approvalOutcome,
  buildApprovalRecord,
  isSessionId,
  settleApproval,
} from "./model.js";

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export type ApprovalEvent =
  | { type: "registered"; record: ApprovalRecord }
  | { type: "timeout"; record: ApprovalRecord }
  | { type: "resolved"; record: ApprovalRecord };

interface Entry {
  record: ApprovalRecord;
  resolve: (decision: ApprovalDecision) => void;
  timer?: unknown;
}

export type ApprovalRegistration = { ok: true; record: ApprovalRecord; result: Promise<ApprovalDecision> } | Fail;

/**
 * Waits in one process. Stateless HTTP uses `PendingBoard` instead, which
 * applies the same decision rules to the shared document store.
 */
export class ApprovalQueue {
  private readonly pending = new Map<string, Entry>();
  private readonly bySession = new Map<string, Set<string>>();
  private readonly kept = new Map<string, ApprovalRecord>();
  private readonly terminal: string[] = [];
  private readonly listeners = new Set<(event: ApprovalEvent) => void>();

  constructor(
    private readonly clock: Clock = defaultClock,
    private readonly terminalCap = 500,
  ) {}

  on(listener: (event: ApprovalEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  register(input: BuiltApproval): ApprovalRegistration {
    if (!isSessionId(input.sessionId)) return { ok: false, code: "invalid-argument", error: "Invalid request (sessionId)." };
    const timeoutMs = input.timeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_PENDING_TIMEOUT_MS || timeoutMs > MAX_PENDING_TIMEOUT_MS) {
      return { ok: false, code: "invalid-argument", error: "Invalid request (timeoutMs)." };
    }
    const open = this.bySession.get(input.sessionId);
    if (open && open.size >= MAX_PENDING_PER_SESSION) {
      return { ok: false, code: "failed-precondition", error: "Too many pending requests for this session." };
    }
    const record = buildApprovalRecord({ ...input, timeoutMs }, this.clock.now());
    let resolve!: (decision: ApprovalDecision) => void;
    const result = new Promise<ApprovalDecision>((done) => {
      resolve = done;
    });
    const entry: Entry = { record, resolve };
    const delay = record.expiresAt - this.clock.now();
    entry.timer = this.clock.setTimeout(() => {
      if (this.pending.get(record.id) !== entry) return;
      const settled = settleApproval(entry.record, { type: "timeout" }, this.clock.now());
      if (settled.changed) this.finish(entry, settled.record, "timeout");
    }, Math.max(0, delay));
    this.pending.set(record.id, entry);
    const ids = this.bySession.get(record.sessionId) ?? new Set<string>();
    ids.add(record.id);
    this.bySession.set(record.sessionId, ids);
    this.emit({ type: "registered", record: this.copy(record) });
    return { ok: true, record: this.copy(record), result };
  }

  resolve(roomId: string, approvalId: string, decision: ParsedApprovalDecision, actor: Actor, members: readonly string[]): SettleHit<ApprovalRecord> | Fail {
    const entry = this.pending.get(approvalId);
    if (!entry || entry.record.roomId !== roomId) return this.missing(approvalId);
    const settled = settleApproval(entry.record, { type: "resolve", decision, actor, members }, this.clock.now());
    if (settled.changed) this.finish(entry, settled.record, settled.record.status === "denied" && settled.record.decision?.decision === "deny" && settled.record.decision.reason === "timeout" ? "timeout" : "resolved");
    return { ...settled, record: this.copy(settled.record) };
  }

  /** Withdraws every pending approval for this session. None of them is allowed. */
  cancelSession(sessionId: string, reason = "session_ended"): number {
    const ids = this.bySession.get(sessionId);
    if (!ids) return 0;
    let count = 0;
    for (const id of [...ids]) {
      const entry = this.pending.get(id);
      if (!entry) continue;
      const settled = settleApproval(entry.record, { type: "cancel", reason }, this.clock.now());
      if (settled.changed) {
        this.finish(entry, settled.record, "resolved");
        count += 1;
      }
    }
    return count;
  }

  listPending(filter: { roomId?: string; sessionId?: string } = {}): ApprovalRecord[] {
    const out: ApprovalRecord[] = [];
    for (const entry of this.pending.values()) {
      if (filter.roomId && entry.record.roomId !== filter.roomId) continue;
      if (filter.sessionId && entry.record.sessionId !== filter.sessionId) continue;
      out.push(this.copy(entry.record));
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  get(approvalId: string): ApprovalRecord | undefined {
    const live = this.pending.get(approvalId)?.record ?? this.kept.get(approvalId);
    return live ? this.copy(live) : undefined;
  }

  private missing(approvalId: string): Fail {
    if (this.kept.has(approvalId)) return { ok: false, code: "failed-precondition", error: "This approval is already resolved." };
    return { ok: false, code: "not-found", error: "Unknown approval." };
  }

  private finish(entry: Entry, record: ApprovalRecord, event: "timeout" | "resolved") {
    if (entry.timer !== undefined) this.clock.clearTimeout(entry.timer);
    entry.record = record;
    this.pending.delete(record.id);
    this.bySession.get(record.sessionId)?.delete(record.id);
    const outcome = approvalOutcome(record);
    if (outcome) entry.resolve(outcome);
    this.kept.set(record.id, record);
    this.terminal.push(record.id);
    while (this.terminal.length > this.terminalCap) {
      const dropped = this.terminal.shift();
      if (dropped) this.kept.delete(dropped);
    }
    this.emit({ type: event, record: this.copy(record) });
  }

  private emit(event: ApprovalEvent) {
    for (const listener of this.listeners) listener(event);
  }

  private copy(record: ApprovalRecord): ApprovalRecord {
    return structuredClone(record);
  }
}
