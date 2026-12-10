/**
 * Client message create contract (mirrors firestore.rules and local writeForUi).
 * Only a create with authorId "human", authorUid equal to the signed-in uid,
 * kind "text", and a ts close to now is accepted. Updates and deletes of
 * messages stay owner-only so proposal cards can still be resolved.
 */

export const HUMAN_MESSAGE_TS_SKEW_MS = 60_000;
export const MAX_HUMAN_MESSAGE_TEXT = 8_000;
export const MAX_MEMBER_UIDS = 32;

const UID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export type MessageCreateOk = { ok: true; data: Record<string, unknown> };
export type MessageCreateFail = { ok: false; error: string };

/** Fields a client may set when posting a human message. */
export function humanMessageCreate(
  data: Record<string, unknown>,
  uid: string,
  now = Date.now(),
): MessageCreateOk | MessageCreateFail {
  const authorId = typeof data.authorId === "string" ? data.authorId : "";
  const authorUid = typeof data.authorUid === "string" ? data.authorUid.trim() : "";
  const kind = typeof data.kind === "string" ? data.kind : "";
  const text = typeof data.text === "string" ? data.text : "";
  const ts = typeof data.ts === "number" ? data.ts : NaN;
  if (authorId !== "human") return { ok: false, error: "Only a human text message may be posted." };
  if (kind !== "text") return { ok: false, error: "Only a human text message may be posted." };
  if (!uid || authorUid !== uid) return { ok: false, error: "The message author must be you." };
  if (!text.trim() || text.length > MAX_HUMAN_MESSAGE_TEXT) return { ok: false, error: "Invalid message text." };
  if (!Number.isFinite(ts) || Math.abs(ts - now) > HUMAN_MESSAGE_TS_SKEW_MS) {
    return { ok: false, error: "The message timestamp is out of range." };
  }
  const allowed = new Set(["authorId", "authorUid", "kind", "text", "ts", "targets"]);
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) return { ok: false, error: "Unexpected message field." };
  }
  const out: Record<string, unknown> = { authorId: "human", authorUid, kind: "text", text, ts };
  if (Array.isArray(data.targets)) {
    const targets = data.targets.filter((id): id is string => typeof id === "string" && UID_RE.test(id)).slice(0, 20);
    if (targets.length !== data.targets.length) return { ok: false, error: "Invalid message targets." };
    if (targets.length) out.targets = targets;
  } else if (data.targets !== undefined) {
    return { ok: false, error: "Invalid message targets." };
  }
  return { ok: true, data: out };
}

/** Room member list: unique non-owner uids, at most MAX_MEMBER_UIDS. */
export function cleanMemberUids(raw: unknown, ownerUid: string): string[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_MEMBER_UIDS) return null;
  const owner = ownerUid.trim();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return null;
    const uid = item.trim();
    if (!UID_RE.test(uid) || uid === owner) return null;
    if (!out.includes(uid)) out.push(uid);
  }
  return out.length === raw.length ? out : null;
}

/** Requester for a new approval: server-written lastHumanUid when still a member. */
export function requesterFromRoom(
  room: { lastHumanUid?: unknown; ownerUid?: unknown } | null | undefined,
  members: readonly string[],
  fallbackUid: string,
): string {
  const last = typeof room?.lastHumanUid === "string" ? room.lastHumanUid.trim() : "";
  if (last && members.includes(last)) return last;
  const owner = typeof room?.ownerUid === "string" ? room.ownerUid.trim() : "";
  if (owner && members.includes(owner)) return owner;
  return fallbackUid.trim() || owner;
}

/**
 * Uid to write on lastHumanUid after a human message, or null to leave the room alone.
 * Bridge inbound posts omit authorUid and carry bridgeSource — they must not become
 * (or overwrite) the approval requester.
 */
export function requesterAfterHumanMessage(
  data: { authorUid?: unknown; bridgeSource?: unknown },
  members: readonly string[],
  ownerUid: string,
): string | null {
  if (data.bridgeSource != null) return null;
  const authorUid = typeof data.authorUid === "string" ? data.authorUid.trim() : "";
  if (authorUid && members.includes(authorUid)) return authorUid;
  return ownerUid.trim() || null;
}
