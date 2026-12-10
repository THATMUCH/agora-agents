/**
 * Reply threads: presentation helpers for grouping messages under a root.
 * Floor / epoch / turn limits stay on the room turn — these helpers never grant speech.
 */

export type ThreadMessage = {
  id: string;
  authorId: string;
  threadId?: string;
  ts: number;
  kind?: string;
};

/** True when the message is a reply inside a thread (not the root). */
export function isThreadReply(m: Pick<ThreadMessage, "threadId">): boolean {
  return typeof m.threadId === "string" && m.threadId.length > 0;
}

/**
 * Main timeline: roots and unthreaded messages.
 * Pending Maestro proposal cards stay visible even when raised from a thread,
 * so a human can approve them without opening the panel.
 */
export function mainTimelineMessages<T extends Pick<ThreadMessage, "threadId" | "kind">>(messages: T[]): T[] {
  return messages.filter((m) => !isThreadReply(m) || m.kind === "proposal");
}

/** Root plus every reply that points at that root, in chronological order. */
export function messagesInThread<T extends ThreadMessage>(messages: T[], threadId: string): T[] {
  if (!threadId) return [];
  return messages.filter((m) => m.id === threadId || m.threadId === threadId).sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}

/** Replies only (excludes the root), chronological. */
export function repliesInThread<T extends ThreadMessage>(messages: T[], threadId: string): T[] {
  return messagesInThread(messages, threadId).filter((m) => m.id !== threadId);
}

export type ReplyPreview = {
  count: number;
  lastAuthorId: string;
};

/** Compact preview under a root on the main timeline. */
export function replyPreview(messages: ThreadMessage[], threadId: string): ReplyPreview | null {
  const replies = repliesInThread(messages, threadId);
  if (replies.length === 0) return null;
  const last = replies[replies.length - 1]!;
  return { count: replies.length, lastAuthorId: last.authorId };
}
