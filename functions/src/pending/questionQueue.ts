/**
 * In-process queue of structured questions a bot asks a human.
 *
 * Portions derived from Zooid packages/core/src/elicitation-correlator.ts
 * https://github.com/zooid-ai/zooid
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: the form is a Zod schema, a late answer does not replace
 * the first one, and timeout cancels the question without inventing an answer.
 * The same human-member rule as approvals applies. A bot cannot answer itself.
 */

import {
  type Actor,
  type BuiltQuestion,
  type Fail,
  DEFAULT_PENDING_TIMEOUT_MS,
  MAX_PENDING_PER_SESSION,
  MAX_PENDING_TIMEOUT_MS,
  MIN_PENDING_TIMEOUT_MS,
  type QuestionAnswer,
  type QuestionRecord,
  type SettleHit,
  buildQuestionRecord,
  isSessionId,
  parseAnswer,
  settleQuestion,
} from "./model.js";

import type { Clock } from "./approvalQueue.js";

export type QuestionResponse = { action: "accept"; content: QuestionAnswer } | { action: "decline" } | { action: "cancel"; reason: string };

export type QuestionEvent = { type: "registered"; record: QuestionRecord } | { type: "resolved"; record: QuestionRecord };

interface Entry {
  record: QuestionRecord;
  resolve: (response: QuestionResponse) => void;
  timer?: unknown;
  detach: () => void;
}

export type QuestionRegistration = { ok: true; record: QuestionRecord; result: Promise<QuestionResponse> } | Fail;

export class QuestionQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly bySession = new Map<string, Set<string>>();
  private readonly terminal: string[] = [];
  private readonly listeners = new Set<(event: QuestionEvent) => void>();

  constructor(
    private readonly clock: Clock = {
      now: () => Date.now(),
      setTimeout(fn, ms) {
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
      },
      clearTimeout(handle) {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    },
    private readonly terminalCap = 500,
  ) {}

  on(listener: (event: QuestionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  register(input: BuiltQuestion, signal?: AbortSignal): QuestionRegistration {
    if (!isSessionId(input.sessionId)) return { ok: false, code: "invalid-argument", error: "Invalid request (sessionId)." };
    const timeoutMs = input.timeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_PENDING_TIMEOUT_MS || timeoutMs > MAX_PENDING_TIMEOUT_MS) {
      return { ok: false, code: "invalid-argument", error: "Invalid request (timeoutMs)." };
    }
    const open = this.bySession.get(input.sessionId);
    if (open && open.size >= MAX_PENDING_PER_SESSION) {
      return { ok: false, code: "failed-precondition", error: "Too many pending requests for this session." };
    }
    const record = buildQuestionRecord({ ...input, timeoutMs }, this.clock.now());
    let resolve!: (response: QuestionResponse) => void;
    const result = new Promise<QuestionResponse>((done) => {
      resolve = done;
    });
    const onAbort = () => this.cancel(record.id, "aborted");
    const entry: Entry = {
      record,
      resolve,
      detach: () => signal?.removeEventListener("abort", onAbort),
    };
    entry.timer = this.clock.setTimeout(() => {
      if (this.live(record.id) !== entry) return;
      const settled = settleQuestion(entry.record, { type: "timeout" }, this.clock.now());
      if (settled.changed) this.finish(entry, settled.record, { action: "cancel", reason: "timeout" });
    }, Math.max(0, record.expiresAt - this.clock.now()));
    this.entries.set(record.id, entry);
    const ids = this.bySession.get(record.sessionId) ?? new Set<string>();
    ids.add(record.id);
    this.bySession.set(record.sessionId, ids);
    this.emit({ type: "registered", record: structuredClone(record) });
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    return { ok: true, record: structuredClone(entry.record), result };
  }

  answer(roomId: string, requestId: string, action: "accept", content: unknown, actor: Actor, members: readonly string[]): SettleHit<QuestionRecord> | Fail;
  answer(roomId: string, requestId: string, action: "decline", actor: Actor, members: readonly string[]): SettleHit<QuestionRecord> | Fail;
  answer(roomId: string, requestId: string, action: "accept" | "decline", contentOrActor: unknown, actorOrMembers?: Actor | readonly string[], maybeMembers?: readonly string[]): SettleHit<QuestionRecord> | Fail {
    const entry = this.live(requestId);
    if (!entry || entry.record.roomId !== roomId) return this.missing(requestId);
    const actor = action === "accept" ? (actorOrMembers as Actor) : (contentOrActor as Actor);
    const members = action === "accept" ? (maybeMembers ?? []) : (actorOrMembers as readonly string[]);
    const content = action === "accept" ? contentOrActor : undefined;
    const settled = settleQuestion(entry.record, action === "accept" ? { type: "accept", content, actor, members } : { type: "decline", actor, members }, this.clock.now());
    if (settled.changed) {
      const response: QuestionResponse =
        settled.record.state === "accepted" && settled.record.content
          ? { action: "accept", content: settled.record.content }
          : settled.record.reason === "timeout"
            ? { action: "cancel", reason: "timeout" }
            : { action: "decline" };
      this.finish(entry, settled.record, response);
    }
    return { ...settled, record: structuredClone(settled.record) };
  }

  /** Checks an answer against the question schema without resolving it. */
  checkAnswer(requestId: string, content: unknown): ReturnType<typeof parseAnswer> | Fail {
    const entry = this.entries.get(requestId);
    if (!entry) return { ok: false, code: "not-found", error: "Unknown question." };
    return parseAnswer(entry.record.fields, content);
  }

  cancel(requestId: string, reason: string): boolean {
    const entry = this.live(requestId);
    if (!entry) return false;
    const settled = settleQuestion(entry.record, { type: "cancel", reason }, this.clock.now());
    if (!settled.changed) return false;
    this.finish(entry, settled.record, { action: "cancel", reason: settled.record.reason ?? reason });
    return true;
  }

  cancelSession(sessionId: string, reason = "session_ended"): number {
    const ids = this.bySession.get(sessionId);
    if (!ids) return 0;
    let count = 0;
    for (const id of [...ids]) if (this.cancel(id, reason)) count += 1;
    return count;
  }

  /** Cancels pending questions whose session key is in the list (a closed thread). */
  cancelFor(sessionKeys: readonly string[], reason = "session_ended"): number {
    const keys = new Set(sessionKeys);
    let count = 0;
    for (const entry of [...this.entries.values()]) {
      if (entry.record.state === "pending" && keys.has(entry.record.sessionKey) && this.cancel(entry.record.id, reason)) count += 1;
    }
    return count;
  }

  countForSession(sessionId: string): number {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.record.state === "pending" && entry.record.sessionId === sessionId) count += 1;
    return count;
  }

  listPending(filter: { roomId?: string; sessionId?: string } = {}): QuestionRecord[] {
    const out: QuestionRecord[] = [];
    for (const entry of this.entries.values()) {
      if (entry.record.state !== "pending") continue;
      if (filter.roomId && entry.record.roomId !== filter.roomId) continue;
      if (filter.sessionId && entry.record.sessionId !== filter.sessionId) continue;
      out.push(structuredClone(entry.record));
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  get(requestId: string): QuestionRecord | undefined {
    const entry = this.entries.get(requestId);
    return entry ? structuredClone(entry.record) : undefined;
  }

  private live(requestId: string): Entry | undefined {
    const entry = this.entries.get(requestId);
    return entry && entry.record.state === "pending" ? entry : undefined;
  }

  private missing(requestId: string): Fail {
    if (this.entries.has(requestId)) return { ok: false, code: "failed-precondition", error: "This question is already resolved." };
    return { ok: false, code: "not-found", error: "Unknown question." };
  }

  private finish(entry: Entry, record: QuestionRecord, response: QuestionResponse) {
    if (entry.timer !== undefined) this.clock.clearTimeout(entry.timer);
    entry.detach();
    entry.record = record;
    this.bySession.get(record.sessionId)?.delete(record.id);
    entry.resolve(response);
    this.terminal.push(record.id);
    while (this.terminal.length > this.terminalCap) {
      const dropped = this.terminal.shift();
      if (dropped) this.entries.delete(dropped);
    }
    this.emit({ type: "resolved", record: structuredClone(record) });
  }

  private emit(event: QuestionEvent) {
    for (const listener of this.listeners) listener(event);
  }
}
