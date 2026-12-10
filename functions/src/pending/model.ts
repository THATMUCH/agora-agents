import { randomUUID } from "node:crypto";
import { z } from "zod";
import { containsSecret } from "../guards.js";

/**
 * Shared types, Zod schemas, and the decision rules for the pending queue.
 * An approval times out as a denial. Only an authenticated human among the
 * expected deciders may resolve one, and a bot cannot approve its own request.
 */

export const DEFAULT_PENDING_TIMEOUT_MS = 5 * 60 * 1000;
export const MIN_PENDING_TIMEOUT_MS = 1000;
export const MAX_PENDING_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_PENDING_PER_SESSION = 20;
/** Across every session and room: a bot chooses its session names, so a per-session limit alone does not hold. */
export const MAX_PENDING_PER_BOT = 20;
export const APPROVE_OPTION_ID = "approve";
export const REJECT_OPTION_ID = "reject";

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,80}$/;
const FIELD_NAME_RE = /^[a-z][a-z0-9_]{0,40}$/;

export type PendingCode = "invalid-argument" | "permission-denied" | "not-found" | "failed-precondition" | "unauthenticated";

export type Fail = { ok: false; code: PendingCode; error: string };

export type Actor = { kind: "human"; uid: string } | { kind: "bot"; botId: string };

export interface ApprovalOption {
  optionId: string;
  name: string;
  kind: "allow" | "reject";
}

export interface ApprovalAction {
  kind: "merge" | "deploy" | "command" | "other";
  summary: string;
  command?: string;
  cwd?: string;
}

export type ApprovalDecision =
  | { decision: "allow"; optionId: string }
  | { decision: "deny"; reason: "timeout" | "rejected" }
  | { decision: "cancel"; reason: string };

export interface ApprovalRecord {
  id: string;
  kind: "approval";
  roomId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  title: string;
  action: ApprovalAction;
  options: ApprovalOption[];
  status: "pending" | "allowed" | "denied" | "cancelled";
  decision?: ApprovalDecision;
  /** Human whose message started the turn (falls back to the bot owner). */
  requestedBy: string;
  /** Uids allowed to allow or deny this request. Enforced on resolve. */
  expectedDeciders: string[];
  /** Human who allowed or denied; absent on timeout or cancel. */
  decidedBy?: string;
  createdAt: number;
  expiresAt: number;
  /** When the request left pending (allow, deny, timeout, or cancel). */
  decidedAt?: number;
  /** Reply-thread root id when the ask was raised inside a thread. */
  threadId?: string;
}

export interface QuestionField {
  name: string;
  label: string;
  type: "string" | "number" | "boolean" | "enum";
  required?: boolean;
  options?: string[];
  description?: string;
}

export type QuestionAnswer = Record<string, string | number | boolean>;

export interface QuestionRecord {
  id: string;
  kind: "question";
  roomId: string;
  sessionId: string;
  /** Groups a thread of questions. Defaults to the session id. */
  sessionKey: string;
  agentId: string;
  agentName: string;
  message: string;
  fields: QuestionField[];
  state: "pending" | "accepted" | "declined" | "cancelled";
  content?: QuestionAnswer;
  reason?: string;
  /** Human whose message started the turn (falls back to the bot owner). */
  requestedBy: string;
  /** Uids allowed to answer this question. Enforced on resolve. */
  expectedDeciders: string[];
  /** Human who answered or declined; absent on timeout or cancel. */
  decidedBy?: string;
  createdAt: number;
  expiresAt: number;
  /** When the question left pending. */
  decidedAt?: number;
  /** Reply-thread root id when the ask was raised inside a thread. */
  threadId?: string;
}

export const approvalRequestSchema = z
  .strictObject({
    roomId: z.string().regex(ID_RE),
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(2000),
    kind: z.enum(["merge", "deploy", "command", "other"]),
    command: z.string().min(1).max(2000).optional(),
    cwd: z.string().min(1).max(500).optional(),
    timeoutMs: z.number().int().min(MIN_PENDING_TIMEOUT_MS).max(MAX_PENDING_TIMEOUT_MS).optional(),
    sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
    threadId: z.string().regex(ID_RE).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "command") {
      if (!value.command) ctx.addIssue({ code: "custom", message: "command", path: ["command"] });
      if (!value.cwd) ctx.addIssue({ code: "custom", message: "cwd", path: ["cwd"] });
    }
  });

const questionFieldSchema = z.strictObject({
  name: z.string().regex(FIELD_NAME_RE),
  label: z.string().min(1).max(200),
  type: z.enum(["string", "number", "boolean", "enum"]),
  required: z.boolean().optional(),
  options: z.array(z.string().min(1).max(200)).max(20).optional(),
  description: z.string().max(500).optional(),
});

export const questionRequestSchema = z
  .strictObject({
    roomId: z.string().regex(ID_RE),
    message: z.string().min(1).max(2000),
    fields: z.array(questionFieldSchema).min(1).max(12),
    timeoutMs: z.number().int().min(MIN_PENDING_TIMEOUT_MS).max(MAX_PENDING_TIMEOUT_MS).optional(),
    sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
    threadId: z.string().regex(ID_RE).optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.fields.forEach((field, index) => {
      if (seen.has(field.name)) ctx.addIssue({ code: "custom", message: "duplicate", path: ["fields", index, "name"] });
      seen.add(field.name);
      if (field.type === "enum" && (!field.options || field.options.length < 1)) {
        ctx.addIssue({ code: "custom", message: "options", path: ["fields", index, "options"] });
      }
    });
  });

export const approvalDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("allow"), optionId: z.string().min(1).max(80) }),
  z.strictObject({ decision: z.literal("deny") }),
]);

export type ParsedApprovalDecision = z.infer<typeof approvalDecisionSchema>;

const fail = (code: PendingCode, error: string): Fail => ({ ok: false, code, error });

function schemaError(error: z.ZodError): Fail {
  const path = error.issues[0]?.path.join(".") || "input";
  return fail("invalid-argument", `Invalid request (${path}).`);
}

function looksSecret(parts: (string | undefined)[]): boolean {
  return parts.some((part) => !!part && containsSecret(part));
}

export function parseApprovalRequest(raw: unknown): { ok: true; value: z.infer<typeof approvalRequestSchema> } | Fail {
  const parsed = approvalRequestSchema.safeParse(raw);
  if (!parsed.success) return schemaError(parsed.error);
  const value = {
    ...parsed.data,
    title: parsed.data.title.trim(),
    summary: parsed.data.summary.trim(),
    ...(parsed.data.command ? { command: parsed.data.command.trim() } : {}),
    ...(parsed.data.cwd ? { cwd: parsed.data.cwd.trim() } : {}),
  };
  if (!value.title || !value.summary) return fail("invalid-argument", "Invalid request (title).");
  if (looksSecret([value.title, value.summary, value.command, value.cwd])) return fail("invalid-argument", "Refused: this request looks like a secret.");
  return { ok: true, value };
}

export function parseQuestionRequest(raw: unknown): { ok: true; value: z.infer<typeof questionRequestSchema> } | Fail {
  const parsed = questionRequestSchema.safeParse(raw);
  if (!parsed.success) return schemaError(parsed.error);
  const value = {
    ...parsed.data,
    message: parsed.data.message.trim(),
    fields: parsed.data.fields.map((field) => ({
      ...field,
      label: field.label.trim(),
      ...(field.description ? { description: field.description.trim() } : {}),
      ...(field.options ? { options: field.options.map((option) => option.trim()).filter(Boolean) } : {}),
    })),
  };
  const texts = [value.message, ...value.fields.flatMap((field) => [field.label, field.description, ...(field.options ?? [])])];
  if (looksSecret(texts)) return fail("invalid-argument", "Refused: this question looks like a secret.");
  return { ok: true, value };
}

/** The bot may only name a session of its own. The stored id is `botId` or `botId:suffix`. */
export function sessionForBot(botId: string, suffix?: string): string | null {
  if (!ID_RE.test(botId)) return null;
  if (!suffix) return botId;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(suffix)) return null;
  const sessionId = `${botId}:${suffix}`;
  return SESSION_RE.test(sessionId) ? sessionId : null;
}

export function isSessionId(value: string): boolean {
  return SESSION_RE.test(value);
}

export function isDocId(value: string): boolean {
  return ID_RE.test(value);
}

export function memberUidsOf(room: { ownerUid?: unknown; memberUids?: unknown } | null | undefined): string[] {
  if (!room) return [];
  const owner = typeof room.ownerUid === "string" ? room.ownerUid.trim() : "";
  const extra = Array.isArray(room.memberUids) ? room.memberUids.filter((uid): uid is string => typeof uid === "string" && uid.trim() !== "").map((uid) => uid.trim()) : [];
  return [...new Set([owner, ...extra].filter(Boolean))];
}

/** Room setting: routed (default) or any authenticated member. */
export type ApprovalPolicy = "routed" | "any_member";

export function approvalPolicyOf(room: { approvalPolicy?: unknown } | null | undefined): ApprovalPolicy {
  return room?.approvalPolicy === "any_member" ? "any_member" : "routed";
}

export type PendingKind = ApprovalAction["kind"] | "question";

/**
 * Who may decide. Terminal commands (`command`) are always limited to the
 * machine owner. Otherwise the room policy applies: routed cards go to the
 * requester, the bot owner, and the room owner; `any_member` keeps today's
 * behaviour. A single-person room always resolves to that one member.
 */
export function computeExpectedDeciders(input: {
  members: readonly string[];
  roomOwnerUid: string;
  botOwnerUid: string;
  requestedBy: string;
  policy: ApprovalPolicy;
  kind: PendingKind;
  /** Whose machine would run a terminal command. Defaults to the bot owner. */
  machineOwnerUid?: string;
}): string[] {
  const members = [...new Set(input.members.map((uid) => uid.trim()).filter(Boolean))];
  if (members.length <= 1) return members;

  if (input.kind === "command") {
    const machine = (input.machineOwnerUid ?? input.botOwnerUid).trim();
    if (machine && members.includes(machine)) return [machine];
    const owner = input.roomOwnerUid.trim();
    return owner && members.includes(owner) ? [owner] : [];
  }

  if (input.policy === "any_member") return members;

  const out: string[] = [];
  for (const uid of [input.requestedBy, input.botOwnerUid, input.roomOwnerUid]) {
    const trimmed = uid.trim();
    if (trimmed && members.includes(trimmed) && !out.includes(trimmed)) out.push(trimmed);
  }
  if (out.length > 0) return out;
  const owner = input.roomOwnerUid.trim();
  return owner && members.includes(owner) ? [owner] : [];
}

/**
 * Effective allow-list: stored deciders that are still members.
 * When none remain, fall back to the room owner only (never to every member).
 * Legacy records without expectedDeciders also fall back to the owner.
 */
export function effectiveDeciders(
  expectedDeciders: readonly string[] | undefined,
  members: readonly string[],
  roomOwnerUid = "",
): string[] {
  const owner = roomOwnerUid.trim();
  const ownerFallback = owner && members.includes(owner) ? [owner] : members.slice(0, 1);
  if (!expectedDeciders || expectedDeciders.length === 0) return ownerFallback;
  const allowed = [...new Set(expectedDeciders.map((uid) => uid.trim()).filter((uid) => uid && members.includes(uid)))];
  return allowed.length > 0 ? allowed : ownerFallback;
}

/**
 * A resolution is accepted only from an authenticated human who is both a
 * member of the room and an expected decider. A bot actor is refused.
 */
export function authorizeResolver(
  actor: Actor,
  members: readonly string[],
  agentId: string,
  expectedDeciders?: readonly string[],
  roomOwnerUid = "",
): { ok: true; uid: string } | Fail {
  if (actor.kind === "bot") {
    const own = actor.botId === agentId;
    return fail("permission-denied", own ? "A bot cannot approve its own request." : "A bot cannot resolve an approval.");
  }
  const uid = actor.uid.trim();
  if (!uid) return fail("unauthenticated", "Only an authenticated human can resolve this.");
  if (uid === agentId) return fail("permission-denied", "A bot cannot approve its own request.");
  if (!members.includes(uid)) return fail("permission-denied", "Only a member of this room can resolve this.");
  const deciders = effectiveDeciders(expectedDeciders, members, roomOwnerUid);
  if (!deciders.includes(uid)) {
    return fail("permission-denied", "This request is waiting for someone else to decide.");
  }
  return { ok: true, uid };
}

const FIXED_OPTIONS: ApprovalOption[] = [
  { optionId: APPROVE_OPTION_ID, name: "Approve", kind: "allow" },
  { optionId: REJECT_OPTION_ID, name: "Reject", kind: "reject" },
];

export interface BuiltApproval {
  roomId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  title: string;
  action: ApprovalAction;
  requestedBy: string;
  expectedDeciders: string[];
  timeoutMs?: number;
  threadId?: string;
}

export function buildApprovalRecord(input: BuiltApproval, now: number, id = randomUUID()): ApprovalRecord {
  const timeout = input.timeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
  const requestedBy = input.requestedBy.trim();
  const expectedDeciders = [...new Set(input.expectedDeciders.map((uid) => uid.trim()).filter(Boolean))];
  return {
    id,
    kind: "approval",
    roomId: input.roomId,
    sessionId: input.sessionId,
    agentId: input.agentId,
    agentName: input.agentName,
    title: input.title,
    action: structuredClone(input.action),
    options: structuredClone(FIXED_OPTIONS),
    status: "pending",
    requestedBy,
    expectedDeciders,
    createdAt: now,
    expiresAt: now + timeout,
    ...(input.threadId ? { threadId: input.threadId } : {}),
  };
}

export interface BuiltQuestion {
  roomId: string;
  sessionId: string;
  sessionKey?: string;
  agentId: string;
  agentName: string;
  message: string;
  fields: QuestionField[];
  requestedBy: string;
  expectedDeciders: string[];
  timeoutMs?: number;
  threadId?: string;
}

export function buildQuestionRecord(input: BuiltQuestion, now: number, id = randomUUID()): QuestionRecord {
  const timeout = input.timeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
  const requestedBy = input.requestedBy.trim();
  const expectedDeciders = [...new Set(input.expectedDeciders.map((uid) => uid.trim()).filter(Boolean))];
  return {
    id,
    kind: "question",
    roomId: input.roomId,
    sessionId: input.sessionId,
    sessionKey: input.sessionKey || input.sessionId,
    agentId: input.agentId,
    agentName: input.agentName,
    message: input.message,
    fields: structuredClone(input.fields),
    state: "pending",
    requestedBy,
    expectedDeciders,
    createdAt: now,
    expiresAt: now + timeout,
    ...(input.threadId ? { threadId: input.threadId } : {}),
  };
}

/** What the human should read. A command is shown as the exact command, not the bot's title. */
export function approvalLabel(record: Pick<ApprovalRecord, "title" | "action">): string {
  if (record.action.kind === "command" && record.action.command) {
    return record.action.cwd ? `${record.action.command} (${record.action.cwd})` : record.action.command;
  }
  return record.title;
}

export type ApprovalSettle =
  | { type: "resolve"; decision: ParsedApprovalDecision; actor: Actor; members: readonly string[]; roomOwnerUid?: string }
  | { type: "timeout" }
  | { type: "cancel"; reason: string };

export type SettleHit<T> = { ok: true; record: T; changed: true } | { ok: false; code: PendingCode; error: string; record: T; changed: boolean };

function denyApproval(record: ApprovalRecord, reason: "timeout" | "rejected", now: number, decidedBy?: string): ApprovalRecord {
  return { ...record, status: "denied", decision: { decision: "deny", reason }, decidedAt: now, ...(decidedBy ? { decidedBy } : {}) };
}

/** First terminal transition wins. A timed-out approval is denied, never allowed. */
export function settleApproval(record: ApprovalRecord, action: ApprovalSettle, now: number): SettleHit<ApprovalRecord> {
  if (record.status !== "pending") {
    return { ok: false, code: "failed-precondition", error: "This approval is already resolved.", record, changed: false };
  }
  const expired = record.expiresAt <= now;
  if (action.type === "timeout" || (action.type === "resolve" && expired)) {
    if (action.type === "timeout" && !expired) {
      return { ok: false, code: "failed-precondition", error: "This approval has not timed out.", record, changed: false };
    }
    const denied = denyApproval(record, "timeout", now);
    if (action.type === "timeout") return { ok: true, record: denied, changed: true };
    return { ok: false, code: "failed-precondition", error: "Timed out. The approval was denied.", record: denied, changed: true };
  }
  if (action.type === "cancel") {
    const reason = action.reason.trim().slice(0, 80) || "cancelled";
    return {
      ok: true,
      changed: true,
      record: { ...record, status: "cancelled", decision: { decision: "cancel", reason }, decidedAt: now },
    };
  }
  const auth = authorizeResolver(action.actor, action.members, record.agentId, record.expectedDeciders, action.roomOwnerUid ?? "");
  if (!auth.ok) return { ...auth, record, changed: false };
  const decision = action.decision;
  if (decision.decision === "deny") return { ok: true, changed: true, record: denyApproval(record, "rejected", now, auth.uid) };
  const option = record.options.find((item) => item.optionId === decision.optionId);
  if (!option || option.kind !== "allow") {
    return { ok: false, code: "invalid-argument", error: "That option cannot approve this request.", record, changed: false };
  }
  return {
    ok: true,
    changed: true,
    record: {
      ...record,
      status: "allowed",
      decision: { decision: "allow", optionId: option.optionId },
      decidedBy: auth.uid,
      decidedAt: now,
    },
  };
}

/** True only for the exact command and folder stored on an allowed record. */
export function commandMayRun(record: ApprovalRecord): { ok: true; command: string; cwd: string } | { ok: false; reason: string } {
  if (record.action.kind !== "command") return { ok: false, reason: "not_a_command" };
  if (record.status !== "allowed" || record.decision?.decision !== "allow" || record.decision.optionId !== APPROVE_OPTION_ID) {
    return { ok: false, reason: "not_approved" };
  }
  const option = record.options.find((item) => item.optionId === APPROVE_OPTION_ID);
  if (!option || option.kind !== "allow" || !record.action.command || !record.action.cwd) return { ok: false, reason: "not_approved" };
  return { ok: true, command: record.action.command, cwd: record.action.cwd };
}

export function approvalPatch(record: ApprovalRecord): Record<string, unknown> {
  return {
    status: record.status,
    ...(record.decision ? { decision: record.decision } : {}),
    ...(record.decidedAt !== undefined ? { decidedAt: record.decidedAt } : {}),
    ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}),
  };
}

function answerSchema(fields: QuestionField[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    let value: z.ZodType;
    if (field.type === "string") value = z.string().min(1).max(2000);
    else if (field.type === "number") value = z.number().finite();
    else if (field.type === "boolean") value = z.boolean();
    else value = z.enum((field.options ?? ["invalid"]) as [string, ...string[]]);
    shape[field.name] = field.required === false ? value.optional() : value;
  }
  return z.strictObject(shape);
}

export function parseAnswer(fields: QuestionField[], content: unknown): { ok: true; content: QuestionAnswer } | Fail {
  const parsed = answerSchema(fields).safeParse(content);
  if (!parsed.success) return fail("invalid-argument", "The answer does not match the question.");
  const clean: QuestionAnswer = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined) continue;
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return fail("invalid-argument", "The answer does not match the question.");
      if (containsSecret(text)) return fail("invalid-argument", "Refused: that answer looks like a secret.");
      clean[key] = text;
    } else if (typeof value === "number" || typeof value === "boolean") clean[key] = value;
  }
  return { ok: true, content: clean };
}

export type QuestionSettle =
  | { type: "accept"; content: unknown; actor: Actor; members: readonly string[]; roomOwnerUid?: string }
  | { type: "decline"; actor: Actor; members: readonly string[]; roomOwnerUid?: string }
  | { type: "timeout" }
  | { type: "cancel"; reason: string };

export function settleQuestion(record: QuestionRecord, action: QuestionSettle, now: number): SettleHit<QuestionRecord> {
  if (record.state !== "pending") {
    return { ok: false, code: "failed-precondition", error: "This question is already resolved.", record, changed: false };
  }
  const expired = record.expiresAt <= now;
  if (action.type === "timeout" || ((action.type === "accept" || action.type === "decline") && expired)) {
    if (action.type === "timeout" && !expired) {
      return { ok: false, code: "failed-precondition", error: "This question has not timed out.", record, changed: false };
    }
    const cancelled: QuestionRecord = { ...record, state: "cancelled", reason: "timeout", decidedAt: now };
    if (action.type === "timeout") return { ok: true, record: cancelled, changed: true };
    return { ok: false, code: "failed-precondition", error: "Timed out. The question was cancelled.", record: cancelled, changed: true };
  }
  if (action.type === "cancel") {
    const reason = action.reason.trim().slice(0, 80) || "cancelled";
    return { ok: true, changed: true, record: { ...record, state: "cancelled", reason, decidedAt: now } };
  }
  const auth = authorizeResolver(action.actor, action.members, record.agentId, record.expectedDeciders, action.roomOwnerUid ?? "");
  if (!auth.ok) return { ...auth, record, changed: false };
  if (action.type === "decline") {
    return { ok: true, changed: true, record: { ...record, state: "declined", reason: "declined", decidedBy: auth.uid, decidedAt: now } };
  }
  const answer = parseAnswer(record.fields, action.content);
  if (!answer.ok) return { ...answer, record, changed: false };
  return {
    ok: true,
    changed: true,
    record: { ...record, state: "accepted", content: answer.content, decidedBy: auth.uid, decidedAt: now },
  };
}

export function questionPatch(record: QuestionRecord): Record<string, unknown> {
  return {
    state: record.state,
    ...(record.reason ? { reason: record.reason } : {}),
    ...(record.content ? { content: record.content } : {}),
    ...(record.decidedAt !== undefined ? { decidedAt: record.decidedAt } : {}),
    ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}),
  };
}

export function approvalOutcome(record: ApprovalRecord): ApprovalDecision | null {
  return record.decision ?? null;
}
