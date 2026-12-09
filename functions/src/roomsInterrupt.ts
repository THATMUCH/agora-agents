/**
 * Interrupt a room turn: bump epoch, return the floor to the human, and post a
 * system note. Used by the interruptRoom callable (hosted + local). The
 * browser must not write the orchestrator/system message itself.
 */
import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { memberUidsOf } from "./pending/model.js";
import { isRoomArchived } from "./roomsLifecycle.js";

export type InterruptTurn = {
  state?: unknown;
  speakerId?: unknown;
  instruction?: unknown;
  epoch?: unknown;
  [key: string]: unknown;
};

export function interruptSystemText(agentName = AGENT_NAME, humanName = HUMAN_NAME): string {
  return `${agentName} · tour interrompu, la main est à ${humanName}.`;
}

/** No-op when the floor is already with the human. */
export function mayInterrupt(turn: InterruptTurn | null | undefined): boolean {
  const state = typeof turn?.state === "string" ? turn.state : "idle";
  return state !== "idle" && state !== "waiting_human";
}

export function interruptTurnPatch(turn: InterruptTurn | null | undefined): {
  state: "waiting_human";
  speakerId: null;
  instruction: null;
  epoch: number;
} {
  const epoch = typeof turn?.epoch === "number" && Number.isFinite(turn.epoch) ? turn.epoch : 0;
  return { state: "waiting_human", speakerId: null, instruction: null, epoch: epoch + 1 };
}

export type InterruptResult =
  | { ok: true; skipped: true }
  | { ok: true; skipped: false; epoch: number; messageId: string; text: string }
  | { ok: false; code: "not-found" | "permission-denied" | "failed-precondition"; error: string };

type DocLike = {
  get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }>;
  update(data: Record<string, unknown>): Promise<unknown>;
  collection(name: string): { add(data: Record<string, unknown>): Promise<{ id: string }> };
};

/**
 * Apply an interrupt for an authenticated room member. Writes turn + system
 * message with the admin SDK (bypasses client message create rules).
 */
export async function interruptRoomFor(
  db: { doc(path: string): DocLike },
  uid: string,
  roomId: string,
  now = Date.now(),
): Promise<InterruptResult> {
  if (!roomId || /[/\\]/.test(roomId)) return { ok: false, code: "not-found", error: "Unknown room." };
  const ref = db.doc(`rooms/${roomId}`);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, code: "not-found", error: "Unknown room." };
  const room = snap.data() ?? {};
  if (isRoomArchived(room)) return { ok: false, code: "failed-precondition", error: "This room is archived." };
  const members = memberUidsOf(room);
  if (!members.includes(uid)) return { ok: false, code: "permission-denied", error: "Only a member of this room can interrupt." };
  const turn = (room.turn && typeof room.turn === "object" ? room.turn : {}) as InterruptTurn;
  if (!mayInterrupt(turn)) return { ok: true, skipped: true };
  const patch = interruptTurnPatch(turn);
  const text = interruptSystemText();
  await ref.update({
    "turn.state": patch.state,
    "turn.speakerId": patch.speakerId,
    "turn.instruction": patch.instruction,
    "turn.epoch": patch.epoch,
  });
  const msg = await ref.collection("messages").add({
    authorId: "orchestrator",
    kind: "system",
    text,
    ts: now,
  });
  return { ok: true, skipped: false, epoch: patch.epoch, messageId: msg.id, text };
}
