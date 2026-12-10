import type { Message } from "../types";
import { approvalUi } from "./approvalUi";
import { currentLanguage } from "./uiLanguage";
import { messageForError } from "./userError";

/**
 * Pending approvals opened by bots (MCP `request_approval`, `functions/src/pending`).
 * The UI reads `rooms/{room}/approvals`; only the server callable `resolvePending` decides.
 */

export type ApprovalKind = "merge" | "deploy" | "command" | "other";
export type ApprovalStatus = "pending" | "allowed" | "denied" | "cancelled";

export interface RoomApproval {
  id: string;
  agentId: string;
  agentName: string;
  title: string;
  summary: string;
  kind: ApprovalKind;
  command?: string;
  cwd?: string;
  status: ApprovalStatus;
  /** Denied because nobody answered in time. */
  timedOut?: boolean;
  requestedBy?: string;
  expectedDeciders?: string[];
  decidedBy?: string;
  decidedAt?: number;
  createdAt: number;
  expiresAt: number;
  /** Reply-thread root id when the ask was raised inside a thread. */
  threadId?: string;
}

/** What the UI shows: a pending request past its deadline is denied even if the server has not written yet. */
export type ApprovalState = ApprovalStatus | "expired";

/** Most recent approvals the UI loads. */
export const APPROVAL_WINDOW = 50;

const KINDS: readonly string[] = ["merge", "deploy", "command", "other"];
const STATUSES: readonly string[] = ["pending", "allowed", "denied", "cancelled"];

/** @deprecated Prefer `approvalUi(lang).kindLabel`. Kept for existing French-only call sites. */
export const APPROVAL_KIND_LABEL: Record<ApprovalKind, string> = approvalUi("fr").kindLabel;

const text = (value: unknown) => (typeof value === "string" ? value : "");

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}

/** Document from the store → displayable request, or `null` if incomplete: never show buttons on a dubious document. */
export function approvalFromData(id: string, data: Record<string, unknown>): RoomApproval | null {
  const action = (data.action && typeof data.action === "object" ? data.action : {}) as Record<string, unknown>;
  const kind = text(action.kind);
  const status = text(data.status);
  const { createdAt, expiresAt } = data;
  if (!id || !KINDS.includes(kind) || !STATUSES.includes(status) || typeof createdAt !== "number" || typeof expiresAt !== "number") return null;
  const agentId = text(data.agentId);
  const title = text(data.title);
  const command = text(action.command);
  const cwd = text(action.cwd);
  if (!agentId || !title || (kind === "command" && !command)) return null;
  const decision = (data.decision && typeof data.decision === "object" ? data.decision : {}) as Record<string, unknown>;
  const threadId = text(data.threadId);
  const requestedBy = text(data.requestedBy);
  const expectedDeciders = stringList(data.expectedDeciders);
  const decidedBy = text(data.decidedBy) || text(data.resolvedBy);
  const decidedAt = typeof data.decidedAt === "number" ? data.decidedAt : typeof data.resolvedAt === "number" ? data.resolvedAt : undefined;
  return {
    id,
    agentId,
    agentName: text(data.agentName) || agentId,
    title,
    summary: text(action.summary),
    kind: kind as ApprovalKind,
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
    status: status as ApprovalStatus,
    ...(decision.reason === "timeout" ? { timedOut: true } : {}),
    ...(requestedBy ? { requestedBy } : {}),
    ...(expectedDeciders.length ? { expectedDeciders } : {}),
    ...(decidedBy ? { decidedBy } : {}),
    ...(decidedAt !== undefined ? { decidedAt } : {}),
    createdAt,
    expiresAt,
    ...(threadId ? { threadId } : {}),
  };
}

export function approvalState(a: RoomApproval, now: number): ApprovalState {
  if (a.status === "pending") return a.expiresAt <= now ? "expired" : "pending";
  return a.status === "denied" && a.timedOut ? "expired" : a.status;
}

/**
 * True when this human may click Allow / Reject in the UI.
 * Missing uid (demo mode) keeps the buttons visible; the server still enforces when signed in.
 */
export function canDecideApproval(a: Pick<RoomApproval, "expectedDeciders">, uid: string | null | undefined): boolean {
  if (!uid) return true;
  const deciders = a.expectedDeciders;
  if (!deciders || deciders.length === 0) return true;
  return deciders.includes(uid);
}

/** Time left, rounded down so the UI never promises more than the real deadline. */
export function timeLeft(a: Pick<RoomApproval, "expiresAt">, now: number, language?: string): string {
  const ui = approvalUi(language ?? currentLanguage());
  const minutes = Math.floor((a.expiresAt - now) / 60_000);
  return minutes < 1 ? ui.timeLeftSoon : ui.timeLeftMinutes(minutes);
}

/** @deprecated Prefer `approvalUi(lang).outcome`. */
export const APPROVAL_OUTCOME: Record<Exclude<ApprovalState, "pending">, string> = approvalUi("fr").outcome;

export type ThreadEntry = { type: "message"; message: Message } | { type: "approval"; approval: RoomApproval };

/**
 * Le fil du salon : les demandes tranchées prennent place parmi les messages, à leur date de dépôt ;
 * celles en attente sont à part, pour rester sous les yeux en bas de la conversation.
 * `messagesTruncated` : seuls les derniers messages sont chargés, les traces plus anciennes qu'eux sont laissées de côté.
 */
export function buildThread(messages: Message[], approvals: RoomApproval[], now: number, messagesTruncated = false): { thread: ThreadEntry[]; waiting: RoomApproval[] } {
  const ordered = [...approvals].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const waiting = ordered.filter((a) => approvalState(a, now) === "pending");
  const oldest = messagesTruncated ? (messages[0]?.ts ?? 0) : 0;
  const done = ordered.filter((a) => approvalState(a, now) !== "pending" && a.createdAt >= oldest);
  const thread: ThreadEntry[] = [];
  let next = 0;
  for (const message of messages) {
    while (next < done.length && done[next].createdAt < message.ts) thread.push({ type: "approval", approval: done[next++] });
    thread.push({ type: "message", message });
  }
  for (const approval of done.slice(next)) thread.push({ type: "approval", approval });
  return { thread, waiting };
}

/** Un seul caractère à la fois : aucune répétition, donc aucun coût caché sur un texte écrit par un bot. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}⠀]/u;
const ASCII = /^[\x00-\x7f]$/;

export interface TextPart {
  text: string;
  /** Signalement ajouté par l'interface à la place d'un caractère invisible. */
  mark: boolean;
}

const codePoint = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Rend visible tout ce qu'un texte pourrait cacher : caractères de contrôle, de sens d'écriture (qui inversent l'ordre
 * affiché), de largeur nulle, espaces inhabituelles. `markNewlines` : pour une commande, un saut de ligne se signale aussi.
 */
export function revealText(value: string, markNewlines = false): TextPart[] {
  const parts: TextPart[] = [];
  const push = (text: string, mark: boolean) => {
    const last = parts.at(-1);
    if (last && !mark && !last.mark) last.text += text;
    else parts.push({ text, mark });
  };
  for (const ch of value) {
    if (ch === " " || (ch === "\n" && !markNewlines)) push(ch, false);
    else if (ch === "\n") {
      push("⏎", true);
      push(ch, false);
    } else if (ch === "\t") push("⇥", true);
    else if (HIDDEN.test(ch)) push(`⟨${codePoint(ch)}⟩`, true);
    else push(ch, false);
  }
  return parts;
}

/** Checks to surface before allowing a command and its folder. */
export function commandWarnings(command: string, cwd = "", language?: string): string[] {
  const ui = approvalUi(language ?? currentLanguage());
  const all = [...command, ...cwd];
  const hidden = all.some((ch) => ch !== " " && ch !== "\n" && ch !== "\t" && HIDDEN.test(ch));
  const foreign = all.some((ch) => !ASCII.test(ch) && !HIDDEN.test(ch));
  return [
    ...(hidden ? [ui.warnings.hidden] : []),
    ...(command.includes("\n") ? [ui.warnings.multiline] : []),
    ...(foreign ? [ui.warnings.nonAscii] : []),
  ];
}

/** Réponse refusée par le serveur → phrase lisible, sans détail technique. */
export function approvalErrorMessage(error: unknown): string {
  return messageForError(error);
}
