import { AGENT_NAME } from "../config";
import { HUMAN } from "./agents";
import { takeAddressedBotIds } from "./agentMentions";
import {
  appendQueuedHuman,
  normalizeBusyInputDefault,
  resolveBusyMode,
  type BusyInputMode,
  type QueuedHuman,
  type SteerNote,
} from "./busyInput";
import { containsSecret } from "../../functions/src/guards";
import type { RoomStore } from "./store";
import type { Agent } from "../types";

export type SendHumanResult =
  | { ok: true; mode: BusyInputMode; fallback: boolean; reason: string | null }
  | { ok: false; error: string };

function busy(store: RoomStore): boolean {
  const state = store.getSnapshot().turn.state;
  return state === "waiting_bot" || state === "summarizing";
}

function speakerOf(store: RoomStore): { id: string | null; mode?: Agent["mode"] | null } {
  const snap = store.getSnapshot();
  const id = snap.turn.speakerId;
  if (!id) return { id: null, mode: null };
  const agent = snap.agents.find((a) => a.id === id);
  return { id, mode: agent?.mode ?? null };
}

/**
 * Admin writes in the room. While a bot holds the floor, `mode` chooses interrupt / queue / steer.
 * Default (and when the room is idle) is interrupt — same as before.
 */
export function sendHumanMessage(store: RoomStore, text: string, mode: BusyInputMode = "interrupt"): SendHumanResult {
  const targets = takeAddressedBotIds();
  const clean = text.trim();
  if (!clean) return { ok: false, error: "Empty message." };
  if (containsSecret(clean)) return { ok: false, error: "Refused: the message looks like a secret (key, token). No secrets in the room." };

  const requested = normalizeBusyInputDefault(mode);
  if (!busy(store) || requested === "interrupt") {
    store.postMessage({ authorId: "human", kind: "text", text: clean, ...(targets ? { targets } : {}) });
    return { ok: true, mode: "interrupt", fallback: false, reason: null };
  }

  const resolved = resolveBusyMode(requested, speakerOf(store));
  if (resolved.mode === "queue") return enqueueHuman(store, clean, targets ?? null, resolved.fallback, resolved.reason);
  return steerHuman(store, clean, resolved.fallback, resolved.reason);
}

function enqueueHuman(
  store: RoomStore,
  text: string,
  targets: string[] | null,
  fallback: boolean,
  reason: string | null,
): SendHumanResult {
  const turn = store.getSnapshot().turn;
  // Capacity check before writing so a full queue leaves no orphan message.
  const probe = appendQueuedHuman(turn.queuedHuman, { id: "probe", text, ts: 0 });
  if (!probe.ok) return { ok: false, error: probe.error };
  const msg = store.postMessage({ authorId: "human", kind: "queued", text });
  const item: QueuedHuman = { id: msg.id, text, ts: msg.ts, ...(targets ? { targets } : {}) };
  const next = appendQueuedHuman(turn.queuedHuman, item);
  if (!next.ok) return { ok: false, error: next.error };
  store.setTurn({ queuedHuman: next.queue });
  return { ok: true, mode: "queue", fallback, reason };
}

function steerHuman(store: RoomStore, text: string, fallback: boolean, reason: string | null): SendHumanResult {
  const turn = store.getSnapshot().turn;
  const msg = store.postMessage({ authorId: "human", kind: "steer", text });
  const note: SteerNote = { id: msg.id, text, ts: msg.ts };
  const steers = [...(turn.steers ?? []), note];
  store.setTurn({ steers });
  return { ok: true, mode: "steer", fallback, reason };
}

/**
 * Stop: return the floor to Admin and bump epoch so in-flight Maestro steps and late bot replies are dropped.
 * Also clears any queued messages and steers for the interrupted round.
 */
export function interruptRoom(store: RoomStore) {
  const t = store.getSnapshot().turn;
  if (t.state === "idle" || t.state === "waiting_human") return;
  store.setTurn({
    state: "waiting_human",
    speakerId: null,
    instruction: null,
    epoch: (t.epoch ?? 0) + 1,
    queuedHuman: [],
    steers: [],
  });
  store.postMessage({ authorId: "orchestrator", kind: "system", text: `${AGENT_NAME} · tour interrompu, la main est à ${HUMAN.name}.` });
}

/**
 * Admin decides on a Maestro proposal card: "validated" stores the decision in memory
 * (possibly edited text), "rejected" discards it. A card already decided does not change again.
 */
export function resolveProposal(store: RoomStore, id: string, verdict: "validated" | "rejected", editedText?: string) {
  const card = store.getSnapshot().messages.find((m) => m.id === id);
  if (!card || card.kind !== "proposal" || card.status !== "pending") return;
  const text = editedText?.trim() || card.text;
  store.updateMessage(id, { status: verdict, text });
  // A setup card is not a decision to keep in memory.
  if (verdict === "validated" && !card.setup) store.addFact({ text: `Décision : ${text}`, source: `${HUMAN.name} (validé)`, kind: "decision" });
}

/**
 * Admin answers a Maestro question card: the answer goes into the room as an Admin message,
 * the card closes, and nothing enters memory (an answer is not a validated decision).
 */
export function answerProposal(store: RoomStore, id: string, answer: string, send: (text: string) => void = (t) => void sendHumanMessage(store, t)) {
  const card = store.getSnapshot().messages.find((m) => m.id === id);
  const text = answer.trim();
  if (!card || card.kind !== "proposal" || card.status !== "pending" || !text) return;
  store.updateMessage(id, { status: "validated" });
  send(text);
}
