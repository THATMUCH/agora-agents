import { notifyBridgePending } from "../bridge/notify.js";
import { inRoom } from "../membership.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { requesterFromRoom } from "../messageWrite.js";
import {
  type Actor,
  type ApprovalRecord,
  type Fail,
  MAX_PENDING_PER_BOT,
  type QuestionRecord,
  approvalDecisionSchema,
  approvalLabel,
  approvalPatch,
  approvalPolicyOf,
  authorizeResolver,
  buildApprovalRecord,
  buildQuestionRecord,
  computeExpectedDeciders,
  isDocId,
  memberUidsOf,
  parseApprovalRequest,
  parseQuestionRequest,
  questionPatch,
  sessionForBot,
  settleApproval,
  settleQuestion,
} from "./model.js";
import type { DocReader, PendingStore } from "./store.js";

/** Optional hook after a pending request is stored (Telegram bridge notify, etc.). */
export type PendingCreatedHook = (event: {
  kind: "approval" | "question";
  roomId: string;
  agentName: string;
  title: string;
  summary?: string;
  actionKind?: string;
  expiresAt: number;
  now: number;
}) => void;

/** Production hook: best-effort Telegram notice. Tests omit this. */
export const bridgePendingHook: PendingCreatedHook = (event) => {
  void notifyBridgePending(
    {
      kind: event.kind,
      roomId: event.roomId,
      agentName: event.agentName,
      title: event.title,
      ...(event.summary ? { summary: event.summary } : {}),
      ...(event.actionKind ? { actionKind: event.actionKind } : {}),
      expiresAt: event.expiresAt,
    },
    event.now,
  );
};

/**
 * Pending approvals and structured questions stored as room documents.
 * Hosted Firestore and the local SQLite store use the same records. Writing
 * them does not create a chat message, so it does not start a bot turn.
 * Timeout denies an approval and cancels a question. Only an expected human
 * decider resolves; the requesting bot cannot.
 */

export interface BotCaller {
  id: string;
  name: string;
  ownerUid: string;
}

export type PublicApproval = {
  id: string;
  roomId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  title: string;
  label: string;
  action: ApprovalRecord["action"];
  status: ApprovalRecord["status"];
  decision?: ApprovalRecord["decision"];
  requestedBy: string;
  expectedDeciders: string[];
  decidedBy?: string;
  decidedAt?: number;
  createdAt: number;
  expiresAt: number;
  threadId?: string;
};

export type PublicQuestion = {
  id: string;
  roomId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  message: string;
  fields: QuestionRecord["fields"];
  state: QuestionRecord["state"];
  content?: QuestionRecord["content"];
  reason?: string;
  requestedBy: string;
  expectedDeciders: string[];
  decidedBy?: string;
  decidedAt?: number;
  createdAt: number;
  expiresAt: number;
  threadId?: string;
};

const fail = (code: Fail["code"], error: string): Fail => ({ ok: false, code, error });

const approvalPath = (roomId: string, id: string) => `rooms/${roomId}/approvals/${id}`;
const questionPath = (roomId: string, id: string) => `rooms/${roomId}/questions/${id}`;
const indexPath = (sessionId: string) => `pending_index/${sessionId}`;
// Its own collection: `bot:suffix` is a valid session id, so a key built that way in `pending_index` could collide.
const botPath = (botId: string) => `pending_bots/${botId}`;
const indexKey = (kind: "approval" | "question", roomId: string, id: string) => `${kind}:${roomId}:${id}`;

function plain(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function asRecord(data: Record<string, unknown> | null): Record<string, unknown> | null {
  return data ? plain(data) : null;
}

function isStatus(value: unknown): value is ApprovalRecord["status"] {
  return value === "pending" || value === "allowed" || value === "denied" || value === "cancelled";
}

function isState(value: unknown): value is QuestionRecord["state"] {
  return value === "pending" || value === "accepted" || value === "declined" || value === "cancelled";
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}

function legacyDecidedBy(data: Record<string, unknown>): string | undefined {
  if (typeof data.decidedBy === "string" && data.decidedBy.trim()) return data.decidedBy.trim();
  if (typeof data.resolvedBy === "string" && data.resolvedBy.trim()) return data.resolvedBy.trim();
  if (typeof data.respondedBy === "string" && data.respondedBy.trim()) return data.respondedBy.trim();
  return undefined;
}

function legacyDecidedAt(data: Record<string, unknown>): number | undefined {
  if (typeof data.decidedAt === "number") return data.decidedAt;
  if (typeof data.resolvedAt === "number") return data.resolvedAt;
  return undefined;
}

function asApproval(data: Record<string, unknown> | null): ApprovalRecord | null {
  if (!data || data.kind !== "approval" || typeof data.id !== "string" || !isStatus(data.status)) return null;
  if (typeof data.roomId !== "string" || typeof data.sessionId !== "string" || typeof data.agentId !== "string") return null;
  if (typeof data.createdAt !== "number" || typeof data.expiresAt !== "number") return null;
  if (!data.action || typeof data.action !== "object" || !Array.isArray(data.options)) return null;
  const requestedBy = typeof data.requestedBy === "string" && data.requestedBy.trim() ? data.requestedBy.trim() : "";
  const expectedDeciders = asStringList(data.expectedDeciders);
  const decidedBy = legacyDecidedBy(data);
  const decidedAt = legacyDecidedAt(data);
  return {
    ...(data as unknown as ApprovalRecord),
    requestedBy,
    expectedDeciders,
    ...(decidedBy ? { decidedBy } : {}),
    ...(decidedAt !== undefined ? { decidedAt } : {}),
  };
}

function asQuestion(data: Record<string, unknown> | null): QuestionRecord | null {
  if (!data || data.kind !== "question" || typeof data.id !== "string" || !isState(data.state)) return null;
  if (typeof data.roomId !== "string" || typeof data.sessionId !== "string" || typeof data.agentId !== "string") return null;
  if (typeof data.createdAt !== "number" || typeof data.expiresAt !== "number" || typeof data.message !== "string") return null;
  if (!Array.isArray(data.fields)) return null;
  const requestedBy = typeof data.requestedBy === "string" && data.requestedBy.trim() ? data.requestedBy.trim() : "";
  const expectedDeciders = asStringList(data.expectedDeciders);
  const decidedBy = legacyDecidedBy(data);
  const decidedAt = legacyDecidedAt(data);
  return {
    ...(data as unknown as QuestionRecord),
    requestedBy,
    expectedDeciders,
    ...(decidedBy ? { decidedBy } : {}),
    ...(decidedAt !== undefined ? { decidedAt } : {}),
  };
}

async function readIndex(reader: DocReader, sessionId: string): Promise<string[]> {
  const doc = await reader.getDoc(indexPath(sessionId));
  if (!doc || !Array.isArray(doc.ids)) return [];
  return doc.ids.filter((id): id is string => typeof id === "string");
}

async function writeIndex(reader: DocReader, sessionId: string, ids: string[]) {
  await reader.setDoc(indexPath(sessionId), { ids });
}

type OpenItem = { key: string; expiresAt: number };

/** What this bot still has open, in every room and session. */
async function readOpen(reader: DocReader, botId: string): Promise<OpenItem[]> {
  const doc = await reader.getDoc(botPath(botId));
  if (!doc || !Array.isArray(doc.items)) return [];
  return (doc.items as unknown[]).filter((item): item is OpenItem => {
    const entry = item as Partial<OpenItem> | null;
    return typeof entry?.key === "string" && typeof entry.expiresAt === "number";
  });
}

function parseIndexKey(value: string): { kind: "approval" | "question"; roomId: string; id: string } | null {
  const parts = value.split(":");
  if (parts.length !== 3) return null;
  const [kind, roomId, id] = parts;
  if ((kind !== "approval" && kind !== "question") || !isDocId(roomId) || !isDocId(id)) return null;
  return { kind, roomId, id };
}

export function publishApproval(record: ApprovalRecord): PublicApproval {
  return {
    id: record.id,
    roomId: record.roomId,
    sessionId: record.sessionId,
    agentId: record.agentId,
    agentName: record.agentName,
    title: record.title,
    label: approvalLabel(record),
    action: structuredClone(record.action),
    status: record.status,
    ...(record.decision ? { decision: structuredClone(record.decision) } : {}),
    requestedBy: record.requestedBy,
    expectedDeciders: [...record.expectedDeciders],
    ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}),
    ...(record.decidedAt !== undefined ? { decidedAt: record.decidedAt } : {}),
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.threadId ? { threadId: record.threadId } : {}),
  };
}

export function publishQuestion(record: QuestionRecord): PublicQuestion {
  return {
    id: record.id,
    roomId: record.roomId,
    sessionId: record.sessionId,
    agentId: record.agentId,
    agentName: record.agentName,
    message: record.message,
    fields: structuredClone(record.fields),
    state: record.state,
    ...(record.content ? { content: structuredClone(record.content) } : {}),
    ...(record.reason ? { reason: record.reason } : {}),
    requestedBy: record.requestedBy,
    expectedDeciders: [...record.expectedDeciders],
    ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}),
    ...(record.decidedAt !== undefined ? { decidedAt: record.decidedAt } : {}),
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.threadId ? { threadId: record.threadId } : {}),
  };
}

export class PendingBoard {
  constructor(
    private readonly store: PendingStore,
    private readonly onCreated: PendingCreatedHook | null = null,
  ) {}

  async requestApproval(bot: BotCaller, raw: unknown, now: number): Promise<{ ok: true; record: PublicApproval } | Fail> {
    const parsed = parseApprovalRequest(raw);
    if (!parsed.ok) return parsed;
    const gate = await this.botRoom(bot, parsed.value.roomId);
    if (!gate.ok) return gate;
    const sessionId = sessionForBot(bot.id, parsed.value.sessionId);
    if (!sessionId) return fail("invalid-argument", "Invalid request (sessionId).");
    const room = await this.room(parsed.value.roomId);
    if (!room) return fail("not-found", "Unknown room.");
    const routing = this.routingFor(bot, room, parsed.value.roomId, parsed.value.kind);
    const record = buildApprovalRecord(
      {
        roomId: parsed.value.roomId,
        sessionId,
        agentId: bot.id,
        agentName: gate.name,
        title: parsed.value.title,
        action: { kind: parsed.value.kind, summary: parsed.value.summary, ...(parsed.value.command ? { command: parsed.value.command } : {}), ...(parsed.value.cwd ? { cwd: parsed.value.cwd } : {}) },
        requestedBy: routing.requestedBy,
        expectedDeciders: routing.expectedDeciders,
        timeoutMs: parsed.value.timeoutMs,
        ...(parsed.value.threadId ? { threadId: parsed.value.threadId } : {}),
      },
      now,
    );
    const saved = await this.insert("approval", record, plain(record), now);
    if (!saved.ok) return saved;
    this.onCreated?.({
      kind: "approval",
      roomId: record.roomId,
      agentName: record.agentName,
      title: record.title,
      summary: record.action.summary,
      actionKind: record.action.kind,
      expiresAt: record.expiresAt,
      now,
    });
    return { ok: true, record: publishApproval(record) };
  }

  async requestQuestion(bot: BotCaller, raw: unknown, now: number): Promise<{ ok: true; record: PublicQuestion } | Fail> {
    const parsed = parseQuestionRequest(raw);
    if (!parsed.ok) return parsed;
    const gate = await this.botRoom(bot, parsed.value.roomId);
    if (!gate.ok) return gate;
    const sessionId = sessionForBot(bot.id, parsed.value.sessionId);
    if (!sessionId) return fail("invalid-argument", "Invalid request (sessionId).");
    const room = await this.room(parsed.value.roomId);
    if (!room) return fail("not-found", "Unknown room.");
    const routing = this.routingFor(bot, room, parsed.value.roomId, "question");
    const record = buildQuestionRecord(
      {
        roomId: parsed.value.roomId,
        sessionId,
        agentId: bot.id,
        agentName: gate.name,
        message: parsed.value.message,
        fields: parsed.value.fields,
        requestedBy: routing.requestedBy,
        expectedDeciders: routing.expectedDeciders,
        timeoutMs: parsed.value.timeoutMs,
        ...(parsed.value.threadId ? { threadId: parsed.value.threadId } : {}),
      },
      now,
    );
    const saved = await this.insert("question", record, plain(record), now);
    if (!saved.ok) return saved;
    this.onCreated?.({
      kind: "question",
      roomId: record.roomId,
      agentName: record.agentName,
      title: record.message,
      expiresAt: record.expiresAt,
      now,
    });
    return { ok: true, record: publishQuestion(record) };
  }

  async readApprovalForBot(botId: string, roomId: string, id: string, now: number): Promise<{ ok: true; record: PublicApproval } | Fail> {
    const current = await this.expireApproval(roomId, id, now);
    if (!current.ok) return current;
    if (current.record.agentId !== botId) return fail("permission-denied", "This approval belongs to another bot.");
    return { ok: true, record: publishApproval(current.record) };
  }

  async readQuestionForBot(botId: string, roomId: string, id: string, now: number): Promise<{ ok: true; record: PublicQuestion } | Fail> {
    const current = await this.expireQuestion(roomId, id, now);
    if (!current.ok) return current;
    if (current.record.agentId !== botId) return fail("permission-denied", "This question belongs to another bot.");
    return { ok: true, record: publishQuestion(current.record) };
  }

  async resolveApproval(uid: string, roomId: string, id: string, raw: unknown, now: number): Promise<{ ok: true; record: PublicApproval } | Fail> {
    const decision = approvalDecisionSchema.safeParse(raw);
    if (!decision.success) return fail("invalid-argument", "Invalid request (decision).");
    const room = await this.room(roomId);
    if (!room) return fail("not-found", "Unknown room.");
    const members = memberUidsOf(room);
    const roomOwnerUid = typeof room.ownerUid === "string" ? room.ownerUid.trim() : "";
    const result = await this.store.transaction(async (tx) => {
      const record = asApproval(asRecord(await tx.getDoc(approvalPath(roomId, id))));
      if (!record || record.roomId !== roomId) return fail("not-found", "Unknown approval.");
      const settled = settleApproval(
        record,
        { type: "resolve", decision: decision.data, actor: { kind: "human", uid }, members, roomOwnerUid },
        now,
      );
      if (settled.changed) await this.persistApproval(tx, settled.record);
      return settled.ok ? { ok: true as const, record: settled.record } : fail(settled.code, settled.error);
    });
    if (!result.ok) return result;
    return { ok: true, record: publishApproval(result.record) };
  }

  async answerQuestion(uid: string, roomId: string, id: string, raw: unknown, now: number): Promise<{ ok: true; record: PublicQuestion } | Fail> {
    const body = raw && typeof raw === "object" ? (raw as { action?: unknown; content?: unknown }) : {};
    if (body.action !== "accept" && body.action !== "decline") return fail("invalid-argument", "Invalid request (action).");
    const room = await this.room(roomId);
    if (!room) return fail("not-found", "Unknown room.");
    const members = memberUidsOf(room);
    const roomOwnerUid = typeof room.ownerUid === "string" ? room.ownerUid.trim() : "";
    const actor: Actor = { kind: "human", uid };
    const result = await this.store.transaction(async (tx) => {
      const record = asQuestion(asRecord(await tx.getDoc(questionPath(roomId, id))));
      if (!record || record.roomId !== roomId) return fail("not-found", "Unknown question.");
      const settled =
        body.action === "accept"
          ? settleQuestion(record, { type: "accept", content: body.content, actor, members, roomOwnerUid }, now)
          : settleQuestion(record, { type: "decline", actor, members, roomOwnerUid }, now);
      if (settled.changed) await this.persistQuestion(tx, settled.record);
      return settled.ok ? { ok: true as const, record: settled.record } : fail(settled.code, settled.error);
    });
    if (!result.ok) return result;
    return { ok: true, record: publishQuestion(result.record) };
  }

  /** Host path: end every pending request opened in this session. Nothing is approved. */
  async cancelSession(sessionId: string, now: number, reason = "session_ended"): Promise<number> {
    const keys = await readIndex(this.store, sessionId);
    let count = 0;
    for (const key of keys) {
      const parsed = parseIndexKey(key);
      if (!parsed) continue;
      const cancelled =
        parsed.kind === "approval"
          ? await this.cancelApproval(parsed.roomId, parsed.id, now, reason)
          : await this.cancelQuestion(parsed.roomId, parsed.id, now, reason);
      if (cancelled) count += 1;
    }
    return count;
  }

  /** A bot may withdraw only the requests it opened in a room it belongs to. */
  async cancelOwn(bot: BotCaller, roomId: string, now: number, sessionSuffix?: string): Promise<{ ok: true; cancelled: number } | Fail> {
    const gate = await this.botRoom(bot, roomId);
    if (!gate.ok) return gate;
    const sessionId = sessionForBot(bot.id, sessionSuffix);
    if (!sessionId) return fail("invalid-argument", "Invalid request (sessionId).");
    let cancelled = 0;
    for (const item of await this.store.listDocs(`rooms/${roomId}/approvals`)) {
      const record = asApproval(item.data);
      if (!record || record.status !== "pending" || record.agentId !== bot.id) continue;
      if (sessionSuffix && record.sessionId !== sessionId) continue;
      if (await this.cancelApproval(roomId, record.id, now, "cancelled")) cancelled += 1;
    }
    for (const item of await this.store.listDocs(`rooms/${roomId}/questions`)) {
      const record = asQuestion(item.data);
      if (!record || record.state !== "pending" || record.agentId !== bot.id) continue;
      if (sessionSuffix && record.sessionId !== sessionId) continue;
      if (await this.cancelQuestion(roomId, record.id, now, "cancelled")) cancelled += 1;
    }
    return { ok: true, cancelled };
  }

  async listForBot(bot: BotCaller, roomId: string, now: number): Promise<{ ok: true; approvals: PublicApproval[]; questions: PublicQuestion[] } | Fail> {
    const gate = await this.botRoom(bot, roomId);
    if (!gate.ok) return gate;
    await this.sweepRoom(roomId, now);
    const approvals: PublicApproval[] = [];
    const questions: PublicQuestion[] = [];
    for (const item of await this.store.listDocs(`rooms/${roomId}/approvals`)) {
      const record = asApproval(item.data);
      if (record && record.status === "pending" && record.agentId === bot.id) approvals.push(publishApproval(record));
    }
    for (const item of await this.store.listDocs(`rooms/${roomId}/questions`)) {
      const record = asQuestion(item.data);
      if (record && record.state === "pending" && record.agentId === bot.id) questions.push(publishQuestion(record));
    }
    return { ok: true, approvals, questions };
  }

  async listForHuman(uid: string, now: number): Promise<{ approvals: PublicApproval[]; questions: PublicQuestion[] }> {
    const rooms = await this.store.listRooms(uid);
    const approvals: PublicApproval[] = [];
    const questions: PublicQuestion[] = [];
    for (const room of rooms) {
      if (!memberUidsOf(room.data).includes(uid) || isRoomArchived(room.data)) continue;
      await this.sweepRoom(room.id, now);
      for (const item of await this.store.listDocs(`rooms/${room.id}/approvals`)) {
        const record = asApproval(item.data);
        if (record?.status === "pending") approvals.push(publishApproval(record));
      }
      for (const item of await this.store.listDocs(`rooms/${room.id}/questions`)) {
        const record = asQuestion(item.data);
        if (record?.state === "pending") questions.push(publishQuestion(record));
      }
    }
    return { approvals, questions };
  }

  private async botRoom(bot: BotCaller, roomId: string): Promise<{ ok: true; name: string } | Fail> {
    if (!isDocId(roomId) || !isDocId(bot.id) || !bot.ownerUid.trim()) return fail("invalid-argument", "Invalid request (roomId).");
    const room = await this.room(roomId);
    if (!room || room.ownerUid !== bot.ownerUid || isRoomArchived(room)) return fail("not-found", "Unknown room.");
    if (!inRoom(room.botIds, bot.id)) return fail("permission-denied", "This bot is not in the room.");
    const name = bot.name.trim().slice(0, 80);
    if (!name) return fail("invalid-argument", "Invalid request (name).");
    return { ok: true, name };
  }

  private async room(roomId: string): Promise<Record<string, unknown> | null> {
    if (!isDocId(roomId)) return null;
    return this.store.getDoc(`rooms/${roomId}`);
  }

  /**
   * Requester comes from server-written `lastHumanUid` on the room (set by the
   * orchestrator when a validated human message is created). Client-written
   * message fields are never consulted. Expected deciders follow the room policy.
   */
  private routingFor(
    bot: BotCaller,
    room: Record<string, unknown>,
    _roomId: string,
    kind: Parameters<typeof computeExpectedDeciders>[0]["kind"],
  ): { requestedBy: string; expectedDeciders: string[] } {
    const members = memberUidsOf(room);
    const roomOwnerUid = typeof room.ownerUid === "string" ? room.ownerUid.trim() : "";
    const requestedBy = requesterFromRoom(room, members, bot.ownerUid);
    const expectedDeciders = computeExpectedDeciders({
      members,
      roomOwnerUid,
      botOwnerUid: bot.ownerUid,
      requestedBy,
      policy: approvalPolicyOf(room),
      kind,
      machineOwnerUid: bot.ownerUid,
    });
    return { requestedBy, expectedDeciders };
  }

  private async insert(
    kind: "approval" | "question",
    record: ApprovalRecord | QuestionRecord,
    data: Record<string, unknown>,
    now: number,
  ): Promise<{ ok: true } | Fail> {
    const { id, roomId, sessionId, agentId, expiresAt } = record;
    const path = kind === "approval" ? approvalPath(roomId, id) : questionPath(roomId, id);
    const key = indexKey(kind, roomId, id);
    return this.store.transaction(async (tx) => {
      const session = await readIndex(tx, sessionId);
      // A request past its deadline no longer waits, even if nobody has read it yet.
      const open = (await readOpen(tx, agentId)).filter((item) => item.expiresAt > now);
      if (open.length >= MAX_PENDING_PER_BOT) return fail("failed-precondition", "Too many pending requests for this bot.");
      const live = new Set(open.map((item) => item.key));
      await tx.setDoc(path, data);
      await writeIndex(tx, sessionId, [...session.filter((item) => live.has(item)), key]);
      await tx.setDoc(botPath(agentId), { items: [...open, { key, expiresAt }] });
      return { ok: true };
    });
  }

  /**
   * Writes a settled request and takes it out of both indexes.
   * Firestore requires every read of a transaction before its first write.
   */
  private async persist(tx: DocReader, kind: "approval" | "question", record: ApprovalRecord | QuestionRecord, patch: Record<string, unknown>) {
    const path = kind === "approval" ? approvalPath(record.roomId, record.id) : questionPath(record.roomId, record.id);
    const key = indexKey(kind, record.roomId, record.id);
    const session = await readIndex(tx, record.sessionId);
    const open = await readOpen(tx, record.agentId);
    await tx.updateDoc(path, patch);
    await writeIndex(tx, record.sessionId, session.filter((item) => item !== key));
    await tx.setDoc(botPath(record.agentId), { items: open.filter((item) => item.key !== key) });
  }

  private async persistApproval(tx: DocReader, record: ApprovalRecord) {
    // Only called with a settled record: a pending one is never rewritten.
    await this.persist(tx, "approval", record, approvalPatch(record));
  }

  private async persistQuestion(tx: DocReader, record: QuestionRecord) {
    await this.persist(tx, "question", record, questionPatch(record));
  }

  private async expireApproval(roomId: string, id: string, now: number): Promise<{ ok: true; record: ApprovalRecord } | Fail> {
    return this.store.transaction(async (tx) => {
      const record = asApproval(asRecord(await tx.getDoc(approvalPath(roomId, id))));
      if (!record || record.roomId !== roomId) return fail("not-found", "Unknown approval.");
      if (record.status === "pending" && record.expiresAt <= now) {
        const settled = settleApproval(record, { type: "timeout" }, now);
        if (settled.changed) await this.persistApproval(tx, settled.record);
        return { ok: true, record: settled.record };
      }
      return { ok: true, record };
    });
  }

  private async expireQuestion(roomId: string, id: string, now: number): Promise<{ ok: true; record: QuestionRecord } | Fail> {
    return this.store.transaction(async (tx) => {
      const record = asQuestion(asRecord(await tx.getDoc(questionPath(roomId, id))));
      if (!record || record.roomId !== roomId) return fail("not-found", "Unknown question.");
      if (record.state === "pending" && record.expiresAt <= now) {
        const settled = settleQuestion(record, { type: "timeout" }, now);
        if (settled.changed) await this.persistQuestion(tx, settled.record);
        return { ok: true, record: settled.record };
      }
      return { ok: true, record };
    });
  }

  private async cancelApproval(roomId: string, id: string, now: number, reason: string): Promise<boolean> {
    const result = await this.store.transaction(async (tx) => {
      const record = asApproval(asRecord(await tx.getDoc(approvalPath(roomId, id))));
      if (!record || record.status !== "pending") return false;
      const settled = settleApproval(record, { type: "cancel", reason }, now);
      if (settled.changed) await this.persistApproval(tx, settled.record);
      return settled.changed;
    });
    return result;
  }

  private async cancelQuestion(roomId: string, id: string, now: number, reason: string): Promise<boolean> {
    const result = await this.store.transaction(async (tx) => {
      const record = asQuestion(asRecord(await tx.getDoc(questionPath(roomId, id))));
      if (!record || record.state !== "pending") return false;
      const settled = settleQuestion(record, { type: "cancel", reason }, now);
      if (settled.changed) await this.persistQuestion(tx, settled.record);
      return settled.changed;
    });
    return result;
  }

  private async sweepRoom(roomId: string, now: number) {
    for (const item of await this.store.listDocs(`rooms/${roomId}/approvals`)) {
      const record = asApproval(item.data);
      if (record?.status === "pending" && record.expiresAt <= now) await this.expireApproval(roomId, record.id, now);
    }
    for (const item of await this.store.listDocs(`rooms/${roomId}/questions`)) {
      const record = asQuestion(item.data);
      if (record?.state === "pending" && record.expiresAt <= now) await this.expireQuestion(roomId, record.id, now);
    }
  }
}

export function createPendingBoard(store: PendingStore, onCreated: PendingCreatedHook | null = bridgePendingHook): PendingBoard {
  return new PendingBoard(store, onCreated);
}

export { authorizeResolver };
