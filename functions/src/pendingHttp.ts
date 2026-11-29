import { HttpsError, onCall } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { requireUser } from "./oauthHttp.js";
import { PendingBoard } from "./pending/board.js";
import type { DbLike } from "./pending/store.js";
import { docStore } from "./pending/store.js";

/**
 * The human side of the pending queue. The signed-in member resolves an
 * approval or answers a question. Bots have no callable here, so a bot cannot
 * approve its own request through this entry point.
 */

const REGION = "europe-west1";
const callableOpts = { region: REGION, invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };

function board(): PendingBoard {
  // The hosted admin client and the local SQLite database expose the same document calls.
  return new PendingBoard(docStore(adminDb() as unknown as DbLike));
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

function raise(code: string, message: string): never {
  throw new HttpsError(code as "invalid-argument", message);
}

export const resolvePending = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const kind = data.kind;
  const roomId = text(data.roomId);
  const id = text(data.id);
  const result =
    kind === "approval"
      ? await board().resolveApproval(uid, roomId, id, data.decision, Date.now())
      : kind === "question"
        ? await board().answerQuestion(uid, roomId, id, data.answer, Date.now())
        : { ok: false as const, code: "invalid-argument" as const, error: "Invalid request (kind)." };
  if (!result.ok) raise(result.code, result.error);
  return result;
});

export const listPending = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  return board().listForHuman(uid, Date.now());
});
