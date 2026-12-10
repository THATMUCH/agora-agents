/**
 * Whitelisted, redacted projection of a room for a read-only share view or export.
 * Re-applies secret detection and makes control / bidi characters visible.
 * Never includes member ids, bot keys, command bodies, terminal output, or Connect data.
 */
import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { containsSecret } from "./guards.js";

export type ShareAuthorRole = "human" | "orchestrator" | "bot" | "system";

export interface ShareMessageView {
  author: string;
  role: ShareAuthorRole;
  kind: "text" | "system" | "proposal";
  text: string;
  status?: "pending" | "validated" | "rejected";
  ts: number;
}

export interface ShareApprovalView {
  agentName: string;
  title: string;
  summary: string;
  kind: "merge" | "deploy" | "command" | "other";
  status: "pending" | "allowed" | "denied" | "cancelled" | "expired";
  ts: number;
}

export interface ShareMemoryView {
  text: string;
  kind?: string;
}

export interface ShareRoomView {
  roomName: string;
  description: string;
  messages: ShareMessageView[];
  approvals: ShareApprovalView[];
  note: string | null;
  memory: ShareMemoryView[] | null;
  readOnly: true;
}

export interface ShareProjectionOptions {
  /** Messages / approvals with ts < sinceTs are omitted. 0 = whole room. */
  sinceTs: number;
  includeNote: boolean;
  includeMemory: boolean;
  /** Display names for bot ids. Unknown bots become "Bot". */
  botNames?: Record<string, string>;
  humanName?: string;
  orchestratorName?: string;
  now?: number;
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}⠀]/u;
const KINDS = new Set(["text", "system", "proposal"]);
const STATUSES = new Set(["pending", "validated", "rejected"]);
const APPROVAL_KINDS = new Set(["merge", "deploy", "command", "other"]);
const APPROVAL_STATUSES = new Set(["pending", "allowed", "denied", "cancelled"]);
const REDACTED = "[redacted]";

const codePoint = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Make control, bidi, zero-width and unusual space characters visible.
 * Mirrors the chat approval reveal without depending on the React app.
 */
export function revealHiddenChars(value: string): string {
  let out = "";
  for (const ch of value) {
    if (ch === " " || ch === "\n" || ch === "\t") out += ch;
    else if (HIDDEN.test(ch)) out += `⟨${codePoint(ch)}⟩`;
    else out += ch;
  }
  return out;
}

/** Strip secrets and reveal hidden characters. Empty / non-string → "". */
export function redactShareText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return "";
  if (containsSecret(trimmed)) return REDACTED;
  return revealHiddenChars(trimmed);
}

function roleOf(authorId: string): ShareAuthorRole {
  if (authorId === "human") return "human";
  if (authorId === "orchestrator" || authorId === "system") return authorId === "system" ? "system" : "orchestrator";
  return "bot";
}

function displayAuthor(authorId: string, opts: ShareProjectionOptions): string {
  if (authorId === "human") return opts.humanName ?? HUMAN_NAME;
  if (authorId === "orchestrator") return opts.orchestratorName ?? AGENT_NAME;
  if (authorId === "system") return "System";
  const named = opts.botNames?.[authorId]?.trim();
  return named || "Bot";
}

type RawMessage = Record<string, unknown> & { id?: string };
type RawApproval = Record<string, unknown> & { id?: string };
type RawMemory = Record<string, unknown>;

function projectMessage(raw: RawMessage, opts: ShareProjectionOptions): ShareMessageView | null {
  const kind = typeof raw.kind === "string" && KINDS.has(raw.kind) ? (raw.kind as ShareMessageView["kind"]) : "text";
  const ts = typeof raw.ts === "number" && Number.isFinite(raw.ts) ? raw.ts : 0;
  if (opts.sinceTs > 0 && ts < opts.sinceTs) return null;
  const authorId = typeof raw.authorId === "string" ? raw.authorId : "system";
  const text = redactShareText(raw.text);
  // Drop empty text messages that were fully redacted to nothing (keep explicit [redacted]).
  if (!text && kind !== "proposal") return null;
  const status =
    kind === "proposal" && typeof raw.status === "string" && STATUSES.has(raw.status)
      ? (raw.status as ShareMessageView["status"])
      : undefined;
  return {
    author: displayAuthor(authorId, opts),
    role: roleOf(authorId),
    kind,
    text: text || (kind === "proposal" ? "(empty proposal)" : ""),
    ...(status ? { status } : {}),
    ts,
  };
}

function projectApproval(raw: RawApproval, opts: ShareProjectionOptions): ShareApprovalView | null {
  const action = (raw.action && typeof raw.action === "object" ? raw.action : {}) as Record<string, unknown>;
  const kind = typeof action.kind === "string" && APPROVAL_KINDS.has(action.kind) ? (action.kind as ShareApprovalView["kind"]) : null;
  const statusRaw = typeof raw.status === "string" ? raw.status : "";
  if (!kind || !APPROVAL_STATUSES.has(statusRaw)) return null;
  const createdAt = typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
  if (opts.sinceTs > 0 && createdAt < opts.sinceTs) return null;
  const expiresAt = typeof raw.expiresAt === "number" ? raw.expiresAt : 0;
  const now = opts.now ?? Date.now();
  const decision = (raw.decision && typeof raw.decision === "object" ? raw.decision : {}) as Record<string, unknown>;
  let status: ShareApprovalView["status"] = statusRaw as ShareApprovalView["status"];
  if (status === "pending" && expiresAt > 0 && expiresAt <= now) status = "expired";
  else if (status === "denied" && decision.reason === "timeout") status = "expired";
  const agentName = redactShareText(raw.agentName) || "Bot";
  const title = redactShareText(raw.title);
  if (!title) return null;
  // Never expose command, cwd, agentId, or any terminal output — summary only.
  return {
    agentName,
    title,
    summary: redactShareText(action.summary),
    kind,
    status,
    ts: createdAt,
  };
}

function projectMemory(raw: RawMemory): ShareMemoryView | null {
  const text = redactShareText(raw.text);
  if (!text) return null;
  const kind = typeof raw.kind === "string" && raw.kind.length <= 40 ? raw.kind : undefined;
  return kind ? { text, kind } : { text };
}

function cleanRoomName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim().slice(0, 60) : "";
  return redactShareText(name) || "Room";
}

function cleanDescription(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return redactShareText(raw.trim().slice(0, 120));
}

function noteFromRoom(room: Record<string, unknown>): string | null {
  const shared = room.shared;
  if (!shared || typeof shared !== "object") return null;
  const note = (shared as { note?: unknown }).note;
  const text = redactShareText(note);
  return text || null;
}

/**
 * Build the public share view from raw room documents.
 * Input may contain secrets or control characters; the output must not.
 */
export function projectRoomShare(
  room: Record<string, unknown>,
  messages: RawMessage[],
  approvals: RawApproval[],
  memory: RawMemory[],
  opts: ShareProjectionOptions,
): ShareRoomView {
  const projectedMessages = messages
    .map((m) => projectMessage(m, opts))
    .filter((m): m is ShareMessageView => !!m)
    .sort((a, b) => a.ts - b.ts);

  const projectedApprovals = approvals
    .map((a) => projectApproval(a, opts))
    .filter((a): a is ShareApprovalView => !!a)
    .sort((a, b) => a.ts - b.ts);

  return {
    roomName: cleanRoomName(room.name),
    description: cleanDescription(room.description),
    messages: projectedMessages,
    approvals: projectedApprovals,
    note: opts.includeNote ? noteFromRoom(room) : null,
    memory: opts.includeMemory
      ? memory.map(projectMemory).filter((m): m is ShareMemoryView => !!m)
      : null,
    readOnly: true,
  };
}
