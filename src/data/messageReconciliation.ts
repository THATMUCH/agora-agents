/**
 * Portions derived from free4chat (https://github.com/i365dev/free4chat).
 * Original path: app/src/common/messageReconciliation.ts
 * Copyright (c) 2021 Dawei Ma, MIT License.
 *
 * Adapted to Agora messages: `id` is the canonical id (free4chat's
 * `messageId`) and `ts` is the wall-clock fallback (free4chat's
 * `createdAt`). `sequence` and `afterSequence` stay optional because
 * Agora's stored messages are ordered by `ts`.
 */

export interface TimelineMessage {
  id?: string;
  /** Server-assigned order, when a message has one. */
  sequence?: number;
  /** Local message that belongs after every room message at this sequence. */
  afterSequence?: number;
  /** Wall-clock fallback for a local message with no sequence anchor. */
  ts?: number;
}

function isCanonicalSequence(value: number | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function hasSameCanonicalIdentity(previous: TimelineMessage, next: TimelineMessage): boolean {
  if (previous.id && next.id && previous.id !== next.id) return false;
  if (isCanonicalSequence(previous.sequence) && isCanonicalSequence(next.sequence) && previous.sequence !== next.sequence) return false;
  return true;
}

/**
 * Reuse objects for messages that are present in both snapshots. A full
 * refresh can keep the previous object when the id and the sequence agree,
 * so a list render does not have to treat every row as new.
 */
export function reconcileCanonicalRoomMessages<T extends TimelineMessage>(previousMessages: readonly T[], nextMessages: readonly T[]): T[] {
  const previousById = new Map<string, T>();
  const previousBySequence = new Map<number, T>();

  for (const message of previousMessages) {
    if (message.id) previousById.set(message.id, message);
    if (isCanonicalSequence(message.sequence)) previousBySequence.set(message.sequence, message);
  }

  return nextMessages.map((nextMessage) => {
    const byId = nextMessage.id ? previousById.get(nextMessage.id) : undefined;
    const bySequence = isCanonicalSequence(nextMessage.sequence) ? previousBySequence.get(nextMessage.sequence) : undefined;

    // If both identities are available, require them to agree before
    // reusing an object. This keeps a malformed or colliding snapshot safe.
    if (byId && hasSameCanonicalIdentity(byId, nextMessage) && (!bySequence || byId === bySequence)) return byId;
    if (bySequence && !byId && hasSameCanonicalIdentity(bySequence, nextMessage)) return bySequence;
    return nextMessage;
  });
}

/**
 * Room messages are the server snapshot. The second list is session-local
 * (a file transfer, for example) and must survive a refresh of the first.
 * Neither list is dropped. Order follows sequence, then an anchor, then `ts`.
 */
export function mergeRoomAndEphemeralMessages<T extends TimelineMessage>(roomMessages: readonly T[], ephemeralMessages: readonly T[]): T[] {
  return [...roomMessages, ...ephemeralMessages]
    .map((message, index) => ({ message, index }))
    .sort((left, right) => {
      const leftSequence = left.message.sequence;
      const rightSequence = right.message.sequence;
      const leftAfterSequence = left.message.afterSequence;
      const rightAfterSequence = right.message.afterSequence;
      const hasLeftSequence = isCanonicalSequence(leftSequence);
      const hasRightSequence = isCanonicalSequence(rightSequence);
      const hasLeftAnchor = isCanonicalSequence(leftAfterSequence);
      const hasRightAnchor = isCanonicalSequence(rightAfterSequence);

      // Room messages occupy their canonical integer sequence. A local
      // message anchored after N belongs after every room message at or
      // before N, and before later room messages.
      if (hasLeftSequence && hasRightSequence) return leftSequence - rightSequence || left.index - right.index;
      if (hasLeftSequence && hasRightAnchor) return leftSequence <= rightAfterSequence ? -1 : 1;
      if (hasLeftAnchor && hasRightSequence) return rightSequence <= leftAfterSequence ? 1 : -1;
      if (hasLeftAnchor && hasRightAnchor) return leftAfterSequence - rightAfterSequence || left.index - right.index;

      // A local message with no anchor stays after sequenced room content,
      // in timestamp order.
      if (hasLeftSequence || hasLeftAnchor) return -1;
      if (hasRightSequence || hasRightAnchor) return 1;
      const leftTs = left.message.ts ?? 0;
      const rightTs = right.message.ts ?? 0;
      return leftTs - rightTs || left.index - right.index;
    })
    .map(({ message }) => message);
}

function samePayload(previous: TimelineMessage, next: TimelineMessage): boolean {
  return JSON.stringify(previous) === JSON.stringify(next);
}

/**
 * Apply a fresh snapshot on top of the messages already on screen.
 * The ported reconcile reuses the previous object whenever the id and the
 * sequence agree, including when the text changed. Agora updates messages
 * in place (a proposal can be validated), so a changed payload keeps the
 * incoming object. Unchanged rows keep their identity.
 */
export function messagesForCommit<T extends TimelineMessage>(previous: readonly T[], incoming: readonly T[]): T[] {
  return reconcileCanonicalRoomMessages(previous, incoming).map((message, index) => {
    const next = incoming[index];
    if (message === next || samePayload(message, next)) return message;
    return next;
  });
}
