/**
 * Interrupt a room turn: bump epoch, return the floor to the human, and post a
 * system note. Used by the interruptRoom callable (hosted + local). The
 * browser must not write the orchestrator/system message itself.
 */
import { randomUUID } from "node:crypto";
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
  queuedHuman: [];
  steers: [];
} {
  const epoch = typeof turn?.epoch === "number" && Number.isFinite(turn.epoch) ? turn.epoch : 0;
  return { state: "waiting_human", speakerId: null, instruction: null, epoch: epoch + 1, queuedHuman: [], steers: [] };
}

export type InterruptResult =
  | { ok: true; skipped: true }
  | { ok: true; skipped: false; epoch: number; messageId: string; text: string }
  | { ok: false; code: "not-found" | "permission-denied" | "failed-precondition"; error: string };

type SnapLike = { exists: boolean; data(): Record<string, unknown> | undefined };
type RefLike = unknown;
type TxLike = {
  get(ref: RefLike): Promise<SnapLike>;
  update(ref: RefLike, data: Record<string, unknown>): void;
  set(ref: RefLike, data: Record<string, unknown>): void;
};

/** Firestore admin and local DocDb both expose doc() + runTransaction(). */
export type InterruptDb = {
  doc(path: string): RefLike;
  runTransaction<T>(fn: (tx: TxLike) => Promise<T>): Promise<T>;
};

/**
 * Apply an interrupt for an authenticated room member. Reads and writes the
 * room (and the system note) in one transaction so a concurrent orchestrator
 * epoch bump is not overwritten with a stale value.
 */
export async function interruptRoomFor(
  db: InterruptDb,
  uid: string,
  roomId: string,
  now = Date.now(),
): Promise<InterruptResult> {
  if (!roomId || /[/\\]/.test(roomId)) return { ok: false, code: "not-found", error: "Unknown room." };
  const roomRef = db.doc(`rooms/${roomId}`);
  const messageId = randomUUID().replace(/-/g, "").slice(0, 20);
  const messageRef = db.doc(`rooms/${roomId}/messages/${messageId}`);
  const text = interruptSystemText();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists) return { ok: false as const, code: "not-found" as const, error: "Unknown room." };
    const room = snap.data() ?? {};
    if (isRoomArchived(room)) return { ok: false as const, code: "failed-precondition" as const, error: "This room is archived." };
    const members = memberUidsOf(room);
    if (!members.includes(uid)) {
      return { ok: false as const, code: "permission-denied" as const, error: "Only a member of this room can interrupt." };
    }
    const turn = (room.turn && typeof room.turn === "object" ? room.turn : {}) as InterruptTurn;
    if (!mayInterrupt(turn)) return { ok: true as const, skipped: true as const };
    const patch = interruptTurnPatch(turn);
    tx.update(roomRef, {
      "turn.state": patch.state,
      "turn.speakerId": patch.speakerId,
      "turn.instruction": patch.instruction,
      "turn.epoch": patch.epoch,
      "turn.queuedHuman": patch.queuedHuman,
      "turn.steers": patch.steers,
    });
    tx.set(messageRef, {
      authorId: "orchestrator",
      kind: "system",
      text,
      ts: now,
    });
    return { ok: true as const, skipped: false as const, epoch: patch.epoch, messageId, text };
  });
}
