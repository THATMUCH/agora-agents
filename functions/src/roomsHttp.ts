import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertCanAdmit } from "./admission/guard.js";
import { cleanCreatedRoomName, cleanInvitedBots, DUPLICATE_ROOM_MESSAGE, roomNameTaken } from "./admission/roomDraft.js";
import { adminDb } from "./admin.js";
import { inRoom } from "./membership.js";
import { requireUser } from "./oauthHttp.js";
import { interruptRoomFor } from "./roomsInterrupt.js";
import { deleteRoomFor, loadOwnedRoom, roomShareTokenHash, setRoomArchivedFor } from "./roomsLifecycle.js";
import { sendWhileBusyFor } from "./roomsSendWhileBusy.js";

const callableOpts = { region: "europe-west1", invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };
/** Delete may cascade large subcollections; allow a long run on both backends. */
const deleteOpts = { ...callableOpts, timeoutSeconds: 300 };

/**
 * Create a room for the signed-in member. The client cannot write the room
 * document itself (`firestore.rules`); this is the path both the hosted app
 * and local mode use, so the admission counter applies to both.
 */
export const createRoomCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const name = cleanCreatedRoomName(data.name);
  if (!name) throw new HttpsError("invalid-argument", "Donne un nom au salon.");
  const bots = cleanInvitedBots(data.botIds);
  if (!bots.ok) throw new HttpsError("invalid-argument", "Liste de bots invalide.");
  const existing = await adminDb().collection("rooms").where("ownerUid", "==", uid).get();
  const names = existing.docs.map((doc) => {
    const fields = doc.data() as { name?: unknown } | undefined;
    return fields?.name;
  });
  if (roomNameTaken(name, names)) throw new HttpsError("already-exists", DUPLICATE_ROOM_MESSAGE);
  await assertCanAdmit("room", uid, Date.now());
  const ref = await adminDb().collection("rooms").add({
    ownerUid: uid,
    name,
    createdAt: Date.now(),
    ...(bots.botIds ? { botIds: bots.botIds } : {}),
    turn: { state: "idle", speakerId: null, turnsSinceHuman: 0 },
  });
  return { id: ref.id };
});

/** Hide a room from the default list. The owner can restore it later. */
export const archiveRoomCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = typeof request.data?.roomId === "string" ? request.data.roomId : "";
  return setRoomArchivedFor(uid, roomId, true, Date.now());
});

/** Put an archived room back in the default list. */
export const unarchiveRoomCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = typeof request.data?.roomId === "string" ? request.data.roomId : "";
  return setRoomArchivedFor(uid, roomId, false, Date.now());
});

/**
 * Permanently delete an archived room the caller owns, with its messages,
 * memory, skills, tasks, approvals, questions, presence, and routines.
 * Archive first. Direct client deletes are refused (`firestore.rules` / local UI API).
 */
export const deleteRoomCall = onCall(deleteOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = typeof request.data?.roomId === "string" ? request.data.roomId : "";
  // Drop the share index before the cascade so a deleted room never stays reachable by token.
  const owned = await loadOwnedRoom(uid, roomId);
  const tokenHash = roomShareTokenHash(owned.data);
  if (tokenHash) await adminDb().doc(`room_shares/${tokenHash}`).delete().catch(() => undefined);
  return deleteRoomFor(uid, roomId);
});

/**
 * Stop the current bot turn: bump epoch, return the floor, post the system note.
 * The client must not write an orchestrator/system message (create rules refuse it).
 * Also clears turn.queuedHuman and turn.steers in the same transaction.
 */
export const interruptRoomCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = typeof request.data?.roomId === "string" ? request.data.roomId : "";
  const result = await interruptRoomFor(adminDb(), uid, roomId, Date.now());
  if (!result.ok) throw new HttpsError(result.code, result.error);
  return result;
});

/**
 * Queue or steer while a bot holds the floor. Clients never write turn.* or
 * non-text message kinds; when the round ends the engine posts a normal text message.
 */
export const sendWhileBusyCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const roomId = typeof data.roomId === "string" ? data.roomId : "";
  const db = adminDb();
  // Speaker mode (API vs MCP) for steer fallback — only bots invited to this room.
  let bots: { id: string; mode?: string }[] = [];
  if (roomId && !/[/\\]/.test(roomId)) {
    const room = await db.doc(`rooms/${roomId}`).get();
    const roomData = room.data();
    const ownerUid = typeof roomData?.ownerUid === "string" ? roomData.ownerUid : "";
    if (ownerUid) {
      const snap = await db.collection("bots").where("ownerUid", "==", ownerUid).get();
      const botIds = roomData?.botIds;
      bots = snap.docs
        .filter((d) => inRoom(botIds, d.id))
        .map((d) => ({ id: d.id, mode: d.data().mode === "api" ? "api" : "mcp" }));
    }
  }
  const result = await sendWhileBusyFor(
    db,
    uid,
    roomId,
    { text: data.text, mode: data.mode, targets: data.targets, threadId: data.threadId },
    Date.now(),
    bots,
  );
  if (!result.ok) {
    throw new HttpsError(result.code, result.error, result.reason ? { reason: result.reason } : undefined);
  }
  return result;
});
