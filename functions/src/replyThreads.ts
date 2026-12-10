/**
 * Reply-thread helpers for bot transcripts. Floor ownership stays on the room turn.
 */

export type ThreadLine = {
  id?: string;
  authorId: string;
  text: string;
  ts: number;
  threadId?: string;
};

/** Root message plus every reply that shares that root id, chronological. */
export function messagesInThread<T extends ThreadLine>(messages: T[], threadId: string): T[] {
  if (!threadId) return [];
  return messages
    .filter((m) => m.id === threadId || m.threadId === threadId)
    .sort((a, b) => a.ts - b.ts || String(a.id ?? "").localeCompare(String(b.id ?? "")));
}

/**
 * Transcript for a threaded turn: root + replies, capped to the last `limit` lines.
 * When `threadId` is absent, returns the last `limit` room messages (main timeline behaviour).
 */
export function transcriptForTurn<T extends ThreadLine>(messages: T[], threadId: string | null | undefined, limit: number): T[] {
  const capped = Math.max(1, limit);
  if (!threadId) return messages.slice(-capped);
  return messagesInThread(messages, threadId).slice(-capped);
}

/**
 * Ensure a fetched root is present even when it fell outside the recent window.
 * `root` is ignored when null/undefined or when the id does not match `threadId`.
 */
export function withThreadRoot<T extends ThreadLine>(messages: T[], threadId: string, root: T | null | undefined): T[] {
  if (!root || root.id !== threadId) return messages;
  if (messages.some((m) => m.id === threadId)) return messages;
  return [root, ...messages];
}
