import { mentionsAgent, type Mentionable } from "./mentions";

/**
 * One list of what is waiting on the human: mentions, approval cards already
 * in the room, and pending approvals or questions from the queue.
 * Marking an item read does not post a message and does not start a bot turn.
 * A handled approval or question leaves the list. A mention leaves once it is read.
 */

export interface InboxMessage {
  id: string;
  roomId: string;
  authorId: string;
  kind: "text" | "system" | "proposal";
  text: string;
  ts: number;
  status?: "pending" | "validated" | "rejected";
}

export interface InboxApproval {
  id: string;
  roomId: string;
  title: string;
  ts: number;
  status: "pending" | "allowed" | "denied" | "cancelled";
}

export interface InboxQuestion {
  id: string;
  roomId: string;
  title: string;
  ts: number;
  state: "pending" | "accepted" | "declined" | "cancelled";
}

export interface InboxItem {
  id: string;
  roomId: string;
  kind: "mention" | "approval" | "question";
  title: string;
  ts: number;
  unread: boolean;
}

export interface InboxGroup {
  roomId: string;
  items: InboxItem[];
}

export interface Inbox {
  groups: InboxGroup[];
  unread: number;
}

export interface InboxReadState {
  readIds: string[];
}

export const MAX_READ_IDS = 500;

const emptyRead = (): InboxReadState => ({ readIds: [] });

/** Keeps a bounded list of item ids. Anything that is not a short string is dropped. */
export function normalizeReadIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string" || !id || id.length > 200 || out.includes(id)) continue;
    out.push(id);
  }
  return out.slice(-MAX_READ_IDS);
}

export function markRead(state: InboxReadState, ids: readonly string[]): InboxReadState {
  return { readIds: normalizeReadIds([...state.readIds, ...ids]) };
}

export function markAllRead(state: InboxReadState, inbox: Inbox): InboxReadState {
  return markRead(state, inbox.groups.flatMap((group) => group.items.map((item) => item.id)));
}

export function buildInbox(input: {
  messages?: readonly InboxMessage[];
  approvals?: readonly InboxApproval[];
  questions?: readonly InboxQuestion[];
  humanNames?: readonly string[];
  read?: InboxReadState;
}): Inbox {
  const read = new Set(normalizeReadIds(input.read?.readIds ?? emptyRead().readIds));
  const known: Mentionable[] = (input.humanNames ?? []).filter((name) => name.trim()).map((name) => ({ id: "human", name: name.trim() }));
  const items: InboxItem[] = [];

  for (const message of input.messages ?? []) {
    if (message.kind === "proposal" && message.status === "pending") {
      const id = `proposal:${message.roomId}:${message.id}`;
      items.push({ id, roomId: message.roomId, kind: "approval", title: message.text, ts: message.ts, unread: !read.has(id) });
      continue;
    }
    if (message.kind !== "text" || message.authorId === "human" || !known.length) continue;
    if (!mentionsAgent(message.text, known, "human")) continue;
    const id = `mention:${message.roomId}:${message.id}`;
    if (read.has(id)) continue;
    items.push({ id, roomId: message.roomId, kind: "mention", title: message.text, ts: message.ts, unread: true });
  }

  for (const approval of input.approvals ?? []) {
    if (approval.status !== "pending") continue;
    const id = `approval:${approval.roomId}:${approval.id}`;
    items.push({ id, roomId: approval.roomId, kind: "approval", title: approval.title, ts: approval.ts, unread: !read.has(id) });
  }

  for (const question of input.questions ?? []) {
    if (question.state !== "pending") continue;
    const id = `question:${question.roomId}:${question.id}`;
    items.push({ id, roomId: question.roomId, kind: "question", title: question.title, ts: question.ts, unread: !read.has(id) });
  }

  items.sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id));
  const byRoom = new Map<string, InboxItem[]>();
  for (const item of items) {
    const group = byRoom.get(item.roomId) ?? [];
    group.push(item);
    byRoom.set(item.roomId, group);
  }
  const groups = [...byRoom.entries()]
    .map(([roomId, group]) => ({ roomId, items: group }))
    .sort((a, b) => (b.items[0]?.ts ?? 0) - (a.items[0]?.ts ?? 0) || a.roomId.localeCompare(b.roomId));
  return { groups, unread: items.filter((item) => item.unread).length };
}
