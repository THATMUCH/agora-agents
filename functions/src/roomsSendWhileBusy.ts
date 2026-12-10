/**
 * sendWhileBusy callable: queue or steer a human message while a bot holds the floor.
 * One transaction appends to turn.queuedHuman or turn.steers. No transcript message is
 * written here; the engine creates a normal kind:"text" message when the queue drains.
 */
import { randomUUID } from "node:crypto";
import {
  appendQueuedHuman,
  appendSteerNote,
  cleanBusyText,
  cleanQueuedHuman,
  cleanSteerNotes,
  normalizeBusyInputDefault,
  resolveBusyMode,
  turnIsBusy,
  type BusyInputMode,
  type QueuedHuman,
  type SteerNote,
} from "./busyInput.js";
import { containsSecret } from "./guards.js";
import { cleanThreadId } from "./messageWrite.js";
import { memberUidsOf } from "./pending/model.js";
import { isRoomArchived } from "./roomsLifecycle.js";

const UID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export type SendWhileBusyInput = {
  text: unknown;
  mode: unknown;
  targets?: unknown;
  threadId?: unknown;
};

export type SendWhileBusyFailReason = "not-busy" | "archived" | "queue-full" | "steer-full" | "unknown-thread";

export type SendWhileBusyResult =
  | { ok: true; action: "queued" | "steer"; id: string; mode: BusyInputMode; fallback: boolean; reason: string | null }
  | {
      ok: false;
      code: "not-found" | "permission-denied" | "failed-precondition" | "invalid-argument" | "resource-exhausted";
      error: string;
      reason?: SendWhileBusyFailReason;
    };

type SnapLike = { exists: boolean; data(): Record<string, unknown> | undefined };
type RefLike = unknown;
type TxLike = {
  get(ref: RefLike): Promise<SnapLike>;
  update(ref: RefLike, data: Record<string, unknown>): void;
};

/** Same shape as InterruptDb — Firestore admin and local DocDb. */
export type SendWhileBusyDb = {
  doc(path: string): RefLike;
  runTransaction<T>(fn: (tx: TxLike) => Promise<T>): Promise<T>;
};

function cleanTargets(raw: unknown): { ok: true; targets?: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true };
  if (!Array.isArray(raw)) return { ok: false, error: "Invalid message targets." };
  if (raw.length > 20) return { ok: false, error: "Invalid message targets." };
  const targets = raw.filter((id): id is string => typeof id === "string" && UID_RE.test(id));
  if (targets.length !== raw.length) return { ok: false, error: "Invalid message targets." };
  return { ok: true, ...(targets.length ? { targets } : {}) };
}

function speakerModeFromBots(speakerId: string | null, bots: { id: string; mode?: string }[]): "mcp" | "api" | "driven" | null {
  if (!speakerId) return null;
  if (speakerId === "orchestrator") return "driven";
  const bot = bots.find((b) => b.id === speakerId);
  if (!bot) return "mcp";
  return bot.mode === "api" ? "api" : "mcp";
}

/**
 * Enqueue a queue or steer item for an authenticated room member.
 * If the turn is no longer busy, returns failed-precondition with reason "not-busy"
 * so the client can fall back to a normal human text create.
 * Queue/steer caps return resource-exhausted (no interrupt fallback).
 *
 * `bots` is optional: when omitted, steer falls back to queue unless the speaker
 * is clearly an MCP id that is not orchestrator (conservative: unknown → mcp).
 */
export async function sendWhileBusyFor(
  db: SendWhileBusyDb,
  uid: string,
  roomId: string,
  input: SendWhileBusyInput,
  now = Date.now(),
  bots: { id: string; mode?: string }[] = [],
): Promise<SendWhileBusyResult> {
  if (!roomId || /[/\\]/.test(roomId)) return { ok: false, code: "not-found", error: "Unknown room." };
  if (!uid || !UID_RE.test(uid)) return { ok: false, code: "permission-denied", error: "Only a member of this room can send while busy." };

  const requested = normalizeBusyInputDefault(input.mode);
  if (requested === "interrupt") {
    return { ok: false, code: "invalid-argument", error: "Use a normal text message to replace the running turn." };
  }

  const textCheck = cleanBusyText(input.text, containsSecret);
  if (!textCheck.ok) return { ok: false, code: "invalid-argument", error: textCheck.error };

  const targetsCheck = cleanTargets(input.targets);
  if (!targetsCheck.ok) return { ok: false, code: "invalid-argument", error: targetsCheck.error };

  let threadId: string | undefined;
  if (input.threadId !== undefined) {
    const cleaned = cleanThreadId(input.threadId);
    if (!cleaned.ok) return { ok: false, code: "invalid-argument", error: cleaned.error };
    threadId = cleaned.threadId;
  }

  const id = randomUUID().replace(/-/g, "").slice(0, 20);
  const roomRef = db.doc(`rooms/${roomId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists) return { ok: false as const, code: "not-found" as const, error: "Unknown room." };
    const room = snap.data() ?? {};
    if (isRoomArchived(room)) {
      return {
        ok: false as const,
        code: "failed-precondition" as const,
        error: "This room is archived.",
        reason: "archived" as const,
      };
    }
    const members = memberUidsOf(room);
    if (!members.includes(uid)) {
      return { ok: false as const, code: "permission-denied" as const, error: "Only a member of this room can send while busy." };
    }

    const turn = (room.turn && typeof room.turn === "object" ? room.turn : {}) as Record<string, unknown>;
    if (!turnIsBusy(turn)) {
      return {
        ok: false as const,
        code: "failed-precondition" as const,
        error: "The room is no longer busy; send a normal message.",
        reason: "not-busy" as const,
      };
    }

    if (threadId) {
      const rootSnap = await tx.get(db.doc(`rooms/${roomId}/messages/${threadId}`));
      if (!rootSnap.exists) {
        return {
          ok: false as const,
          code: "invalid-argument" as const,
          error: "Unknown thread root.",
          reason: "unknown-thread" as const,
        };
      }
    }

    const speakerId = typeof turn.speakerId === "string" ? turn.speakerId : null;
    const resolved = resolveBusyMode(requested, { id: speakerId, mode: speakerModeFromBots(speakerId, bots) });

    if (resolved.mode === "steer") {
      const note: SteerNote = { id, text: textCheck.text, authorUid: uid, ts: now };
      const next = appendSteerNote(cleanSteerNotes(turn.steers), note);
      if (!next.ok) {
        return {
          ok: false as const,
          code: "resource-exhausted" as const,
          error: next.error,
          reason: "steer-full" as const,
        };
      }
      tx.update(roomRef, { "turn.steers": next.steers });
      return { ok: true as const, action: "steer" as const, id, mode: "steer" as const, fallback: false, reason: null };
    }

    // queue (including steer fallback)
    const item: QueuedHuman = {
      id,
      text: textCheck.text,
      authorUid: uid,
      ts: now,
      ...(targetsCheck.targets ? { targets: targetsCheck.targets } : {}),
      ...(threadId ? { threadId } : {}),
    };
    const next = appendQueuedHuman(cleanQueuedHuman(turn.queuedHuman), item);
    if (!next.ok) {
      return {
        ok: false as const,
        code: "resource-exhausted" as const,
        error: next.error,
        reason: "queue-full" as const,
      };
    }
    tx.update(roomRef, { "turn.queuedHuman": next.queue });
    return {
      ok: true as const,
      action: "queued" as const,
      id,
      mode: "queue" as const,
      fallback: resolved.fallback,
      reason: resolved.reason,
    };
  });
}
