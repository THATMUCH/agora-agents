/**
 * Owner-managed read-only share links and exports.
 * Tokens are hashed; enable / disable / rotate are server actions only.
 */
import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { isRoomArchived, loadOwnedRoom } from "./roomsLifecycle.js";
import { projectRoomShare, type ShareRoomView } from "./shareProjection.js";
import { renderShareHtml, renderShareMarkdown, shareExportFilename } from "./shareExport.js";
import { hashShareToken, isShareToken, newShareToken } from "./shareTokens.js";
import { safeRoomId } from "./sharedBoard.js";

export const SHARE_INDEX = "room_shares";

/** Public share metadata stored on the room (no plaintext token). */
export interface RoomShareConfig {
  enabled: boolean;
  tokenHash: string;
  /** 0 = whole room history; otherwise messages/approvals at or after this time. */
  sinceTs: number;
  includeNote: boolean;
  includeMemory: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ShareScope = "whole" | "fromNow";

export interface EnableShareInput {
  roomId: string;
  scope?: ShareScope;
  includeNote?: boolean;
  includeMemory?: boolean;
}

export interface ExportShareInput {
  roomId: string;
  format?: "html" | "markdown";
  scope?: ShareScope;
  includeNote?: boolean;
  includeMemory?: boolean;
}

type ShareIndexDoc = {
  roomId: string;
  ownerUid: string;
  createdAt: number;
};

const indexPath = (tokenHash: string) => `${SHARE_INDEX}/${tokenHash}`;

export function shareConfigFrom(data: Record<string, unknown> | null | undefined): RoomShareConfig | null {
  const raw = data?.share;
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.enabled !== "boolean" || typeof s.tokenHash !== "string" || !s.tokenHash) return null;
  return {
    enabled: s.enabled,
    tokenHash: s.tokenHash,
    sinceTs: typeof s.sinceTs === "number" && Number.isFinite(s.sinceTs) && s.sinceTs >= 0 ? s.sinceTs : 0,
    includeNote: s.includeNote === true,
    includeMemory: s.includeMemory === true,
    createdAt: typeof s.createdAt === "number" ? s.createdAt : 0,
    updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : 0,
  };
}

/** Public status for the owner UI (never includes token or hash). */
export function publicShareStatus(config: RoomShareConfig | null): {
  enabled: boolean;
  sinceTs: number;
  includeNote: boolean;
  includeMemory: boolean;
  createdAt: number;
} {
  if (!config || !config.enabled) {
    return { enabled: false, sinceTs: 0, includeNote: false, includeMemory: false, createdAt: 0 };
  }
  return {
    enabled: true,
    sinceTs: config.sinceTs,
    includeNote: config.includeNote,
    includeMemory: config.includeMemory,
    createdAt: config.createdAt,
  };
}

async function loadBotNames(ownerUid: string): Promise<Record<string, string>> {
  const snap = await adminDb().collection("bots").where("ownerUid", "==", ownerUid).get();
  const names: Record<string, string> = {};
  for (const doc of snap.docs) {
    const data = doc.data() as { name?: unknown };
    if (typeof data.name === "string" && data.name.trim()) names[doc.id] = data.name.trim();
  }
  return names;
}

/** How many messages a share view / export loads (newest first). */
export const SHARE_MESSAGE_LIMIT = 500;

/**
 * From a newest-first batch (as returned by `orderBy ts desc limit N`), keep
 * messages at or after `sinceTs` and return them oldest→newest for display.
 * Local DocDb only supports `==` filters, so the lower bound is applied here.
 */
export function finalizeShareMessageWindow(
  newestFirst: Record<string, unknown>[],
  sinceTs: number,
): Record<string, unknown>[] {
  const kept =
    sinceTs > 0
      ? newestFirst.filter((m) => typeof m.ts === "number" && Number.isFinite(m.ts) && m.ts >= sinceTs)
      : newestFirst;
  return kept.slice().reverse();
}

/**
 * Pure helper for tests: given a full room transcript, apply the same window
 * the store uses (newest `limit`, then sinceTs, then ascending).
 */
export function pickShareMessageWindow(
  messages: Record<string, unknown>[],
  sinceTs: number,
  limit = SHARE_MESSAGE_LIMIT,
): Record<string, unknown>[] {
  const newestFirst = [...messages].sort((a, b) => {
    const ta = typeof a.ts === "number" ? a.ts : 0;
    const tb = typeof b.ts === "number" ? b.ts : 0;
    if (tb !== ta) return tb - ta;
    return String(b.id ?? "").localeCompare(String(a.id ?? ""));
  }).slice(0, limit);
  return finalizeShareMessageWindow(newestFirst, sinceTs);
}

async function loadRoomMessages(roomId: string, sinceTs: number): Promise<Record<string, unknown>[]> {
  // Newest window first so long rooms and "from now on" keep recent messages.
  // (Local DocDb has no `>=` filter; Firestore could use one, but this path is shared.)
  const snap = await adminDb()
    .collection(`rooms/${roomId}/messages`)
    .orderBy("ts", "desc")
    .limit(SHARE_MESSAGE_LIMIT)
    .get();
  const rows: Record<string, unknown>[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  return finalizeShareMessageWindow(rows, sinceTs);
}

async function loadRoomApprovals(roomId: string, sinceTs: number): Promise<Record<string, unknown>[]> {
  const snap = await adminDb().collection(`rooms/${roomId}/approvals`).orderBy("createdAt", "desc").limit(50).get();
  const rows: Record<string, unknown>[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  return rows.filter((a) => sinceTs <= 0 || (typeof a.createdAt === "number" && a.createdAt >= sinceTs));
}

async function loadRoomMemory(roomId: string): Promise<Record<string, unknown>[]> {
  const snap = await adminDb().collection(`rooms/${roomId}/memory`).orderBy("ts", "desc").limit(100).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
}

async function buildView(
  roomId: string,
  room: Record<string, unknown>,
  ownerUid: string,
  opts: { sinceTs: number; includeNote: boolean; includeMemory: boolean; now: number },
): Promise<ShareRoomView> {
  const [messages, approvals, memory, botNames] = await Promise.all([
    loadRoomMessages(roomId, opts.sinceTs),
    loadRoomApprovals(roomId, opts.sinceTs),
    opts.includeMemory ? loadRoomMemory(roomId) : Promise.resolve([]),
    loadBotNames(ownerUid),
  ]);
  return projectRoomShare(room, messages, approvals, memory, {
    sinceTs: opts.sinceTs,
    includeNote: opts.includeNote,
    includeMemory: opts.includeMemory,
    botNames,
    humanName: HUMAN_NAME,
    orchestratorName: AGENT_NAME,
    now: opts.now,
  });
}

async function deleteIndex(tokenHash: string): Promise<void> {
  if (!tokenHash) return;
  await adminDb().doc(indexPath(tokenHash)).delete().catch(() => undefined);
}

/** Remove the share index entry for a room (called on delete). */
export async function deleteShareIndexForRoom(room: Record<string, unknown>): Promise<void> {
  const config = shareConfigFrom(room);
  if (config?.tokenHash) await deleteIndex(config.tokenHash);
}

export async function enableRoomShareFor(uid: string, input: EnableShareInput, now: number): Promise<{ token: string; path: string; share: ReturnType<typeof publicShareStatus> }> {
  const roomId = typeof input.roomId === "string" ? input.roomId : "";
  const owned = await loadOwnedRoom(uid, roomId);
  if (isRoomArchived(owned.data)) throw new HttpsError("failed-precondition", "Restore this room before sharing it.");

  const previous = shareConfigFrom(owned.data);
  if (previous?.tokenHash) await deleteIndex(previous.tokenHash);

  const token = newShareToken();
  const tokenHash = hashShareToken(token);
  const sinceTs = input.scope === "fromNow" ? now : 0;
  const includeNote = input.includeNote === true;
  const includeMemory = input.includeMemory === true;
  const share: RoomShareConfig = {
    enabled: true,
    tokenHash,
    sinceTs,
    includeNote,
    includeMemory,
    createdAt: previous?.createdAt && previous.enabled ? previous.createdAt : now,
    updatedAt: now,
  };

  await adminDb().doc(indexPath(tokenHash)).set({ roomId, ownerUid: uid, createdAt: now } satisfies ShareIndexDoc);
  await adminDb().doc(`rooms/${roomId}`).update({ share });

  return { token, path: `/share/${token}`, share: publicShareStatus(share) };
}

export async function disableRoomShareFor(uid: string, roomId: string, now: number): Promise<{ share: ReturnType<typeof publicShareStatus> }> {
  const owned = await loadOwnedRoom(uid, roomId);
  const previous = shareConfigFrom(owned.data);
  if (previous?.tokenHash) await deleteIndex(previous.tokenHash);
  const share: RoomShareConfig = {
    enabled: false,
    tokenHash: "",
    sinceTs: 0,
    includeNote: false,
    includeMemory: false,
    createdAt: previous?.createdAt ?? 0,
    updatedAt: now,
  };
  await adminDb().doc(`rooms/${roomId}`).update({ share });
  return { share: publicShareStatus(share) };
}

export async function rotateRoomShareFor(uid: string, roomId: string, now: number): Promise<{ token: string; path: string; share: ReturnType<typeof publicShareStatus> }> {
  const owned = await loadOwnedRoom(uid, roomId);
  if (isRoomArchived(owned.data)) throw new HttpsError("failed-precondition", "Restore this room before sharing it.");
  const previous = shareConfigFrom(owned.data);
  if (!previous?.enabled || !previous.tokenHash) throw new HttpsError("failed-precondition", "Sharing is off for this room.");

  await deleteIndex(previous.tokenHash);
  const token = newShareToken();
  const tokenHash = hashShareToken(token);
  const share: RoomShareConfig = { ...previous, tokenHash, updatedAt: now };
  await adminDb().doc(indexPath(tokenHash)).set({ roomId, ownerUid: uid, createdAt: now } satisfies ShareIndexDoc);
  await adminDb().doc(`rooms/${roomId}`).update({ share });
  return { token, path: `/share/${token}`, share: publicShareStatus(share) };
}

export async function getRoomShareStatusFor(uid: string, roomId: string): Promise<{ share: ReturnType<typeof publicShareStatus> }> {
  const owned = await loadOwnedRoom(uid, roomId);
  return { share: publicShareStatus(shareConfigFrom(owned.data)) };
}

export async function exportRoomShareFor(
  uid: string,
  input: ExportShareInput,
  now: number,
): Promise<{ format: "html" | "markdown"; content: string; filename: string }> {
  const roomId = typeof input.roomId === "string" ? input.roomId : "";
  const owned = await loadOwnedRoom(uid, roomId);
  if (isRoomArchived(owned.data)) throw new HttpsError("failed-precondition", "Restore this room before exporting it.");

  const format = input.format === "markdown" ? "markdown" : "html";
  const sinceTs = input.scope === "fromNow" ? now : 0;
  const view = await buildView(roomId, owned.data, uid, {
    sinceTs,
    includeNote: input.includeNote === true,
    includeMemory: input.includeMemory === true,
    now,
  });
  const content = format === "html" ? renderShareHtml(view) : renderShareMarkdown(view);
  return { format, content, filename: shareExportFilename(view.roomName, format) };
}

/**
 * Resolve a public share token to a projected view, or null.
 * Unknown, revoked, rotated, disabled, archived, and deleted rooms all yield null
 * (same empty answer — do not distinguish reasons to the caller).
 */
export async function resolveShareToken(token: string, now: number): Promise<ShareRoomView | null> {
  if (!isShareToken(token)) return null;
  const tokenHash = hashShareToken(token);
  const indexSnap = await adminDb().doc(indexPath(tokenHash)).get();
  const index = indexSnap.data() as ShareIndexDoc | undefined;
  if (!indexSnap.exists || !index || !safeRoomId(index.roomId)) return null;

  const roomSnap = await adminDb().doc(`rooms/${index.roomId}`).get();
  const room = roomSnap.data() as Record<string, unknown> | undefined;
  if (!roomSnap.exists || !room || room.ownerUid !== index.ownerUid) return null;
  if (isRoomArchived(room)) return null;

  const config = shareConfigFrom(room);
  if (!config || !config.enabled || config.tokenHash !== tokenHash) return null;

  return buildView(index.roomId, room, index.ownerUid, {
    sinceTs: config.sinceTs,
    includeNote: config.includeNote,
    includeMemory: config.includeMemory,
    now,
  });
}
