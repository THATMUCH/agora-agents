import type { Turn } from "../engine.js";
import { checkOutgoing } from "../guards.js";
import { ROUTINE_STAMP, isExpiredTrigger } from "./freshness.js";

export interface RoutineBot {
  id: string;
  name: string;
  online: boolean;
  resting: boolean;
}

export type RoutineReason = "busy" | "duplicate" | "expired" | "offline" | "resting" | "unknown_bot" | "rejected";

export type RoutineGrant =
  | { ok: true; patch: Partial<Turn>; note: string }
  | { ok: false; reason: RoutineReason; note?: string };

export interface RoutineTurnInput {
  turn: Turn;
  bot: RoutineBot | undefined;
  now: number;
  firedAt: number;
  ttlMs?: number;
  text: string;
  dedupeKey: string;
  name: string;
}

const safeName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 80) || "routine";

/**
 * Decides whether a routine may take the floor. It never writes a bot message:
 * the patch only asks the orchestrator to give `bot` one turn (`routineHold`).
 * The bot still has to post with `postIfTurn`, and a room that is already speaking
 * is left alone.
 */
export function planRoutineTurn(input: RoutineTurnInput): RoutineGrant {
  const name = safeName(input.name);
  const stamp: Record<string, unknown> = { fired_at: input.firedAt };
  if (typeof input.ttlMs === "number") stamp.ttl_ms = input.ttlMs;
  if (isExpiredTrigger({ content: { [ROUTINE_STAMP]: stamp } }, input.now)) return { ok: false, reason: "expired" };
  if (input.turn.handled === input.dedupeKey) return { ok: false, reason: "duplicate" };

  const checked = checkOutgoing(input.text);
  if (!checked.ok) return { ok: false, reason: "rejected", note: `routine « ${name} » ignorée : le texte est vide, trop long, ou ressemble à un secret.` };

  if (input.turn.state === "waiting_bot" || input.turn.state === "summarizing") return { ok: false, reason: "busy" };
  if (!input.bot) return { ok: false, reason: "unknown_bot", note: `routine « ${name} » ignorée : ce bot n'est pas dans le salon.` };
  if (input.bot.resting) return { ok: false, reason: "resting", note: `routine « ${name} » ignorée : ${input.bot.name} est en repos.` };
  if (!input.bot.online) return { ok: false, reason: "offline", note: `routine « ${name} » ignorée : ${input.bot.name} est hors ligne.` };

  return {
    ok: true,
    note: `routine « ${name} » : la parole passe à ${input.bot.name}.`,
    patch: {
      state: "waiting_bot",
      speakerId: input.bot.id,
      lastSpeakerId: input.bot.id,
      instruction: checked.text,
      routineHold: true,
      turnsSinceHuman: 0,
      epoch: input.turn.epoch + 1,
      since: input.now,
      handled: input.dedupeKey,
    },
  };
}
