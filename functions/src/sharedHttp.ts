import { HttpsError, onCall } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { requireUser } from "./oauthHttp.js";
import { applySharedChange, resolveSharedPath, safeRoomId, writeNote } from "./sharedBoard.js";

const REGION = "europe-west1";
const callableOpts = { region: REGION, invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };

/**
 * Human save of context.md. The version is checked inside the transaction, so a
 * stale editor does not overwrite a newer note. This does not create a message
 * and does not move the turn.
 */
export const saveSharedNote = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = request.data?.roomId;
  if (!safeRoomId(roomId)) throw new HttpsError("invalid-argument", "Salon inconnu.");
  const file = resolveSharedPath(request.data?.path ?? "context.md");
  if (!file.ok || file.file !== "context") throw new HttpsError("invalid-argument", "Seul context.md se réécrit ici.");

  const ref = adminDb().doc(`rooms/${roomId}`);
  const result = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!snap.exists || data?.ownerUid !== uid) return { ok: false as const, code: "room" as const, error: "Ce salon n'est pas à toi." };
    const applied = applySharedChange(data?.shared, (board) => writeNote(board, { text: request.data?.text, expectedVersion: request.data?.version, by: "human", now: Date.now() }));
    if (!applied.ok) return applied;
    tx.update(ref, { shared: applied.stored });
    return { ok: true as const, version: applied.board.noteVersion, note: applied.board.note };
  });
  if (!result.ok) {
    const code = result.code === "stale" ? "failed-precondition" : result.code === "room" ? "permission-denied" : "invalid-argument";
    throw new HttpsError(code, result.error);
  }
  return { version: result.version, note: result.note };
});
