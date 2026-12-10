import { HUMAN } from "./agents";
import { takeAddressedBotIds } from "./agentMentions";
import {
  MAX_BUSY_NOTE_TEXT,
  appendQueuedHuman,
  appendSteerNote,
  normalizeBusyInputDefault,
  resolveBusyMode,
  turnIsBusy,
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

function speakerOf(store: RoomStore): { id: string | null; mode?: Agent["mode"] | null } {
  const snap = store.getSnapshot();
  const id = snap.turn.speakerId;
  if (!id) return { id: null, mode: null };
  const agent = snap.agents.find((a) => a.id === id);
  return { id, mode: agent?.mode ?? null };
}

/**
 * Admin writes in the room. While a bot holds the floor, `mode` chooses interrupt / queue / steer.
 * Hosted/local: queue and steer go through sendWhileBusy (no client turn.* writes).
 * Demo: the in-memory store appends queue/steer items locally.
 */
export function sendHumanMessage(
  store: RoomStore,
  text: string,
  mode: BusyInputMode = "interrupt",
  threadId?: string,
): SendHumanResult {
  const targets = takeAddressedBotIds();
  const clean = text.trim();
  if (!clean) return { ok: false, error: "Empty message." };
  if (containsSecret(clean)) return { ok: false, error: "Refused: the message looks like a secret (key, token). No secrets in the room." };

  const requested = normalizeBusyInputDefault(mode);
  const root = threadId?.trim();
  const busy = turnIsBusy(store.getSnapshot().turn);

  if (!busy || requested === "interrupt") {
    store.postMessage({
      authorId: "human",
      kind: "text",
      text: clean,
      ...(targets ? { targets } : {}),
      ...(root ? { threadId: root } : {}),
    });
    return { ok: true, mode: "interrupt", fallback: false, reason: null };
  }

  if (clean.length > MAX_BUSY_NOTE_TEXT) {
    return { ok: false, error: "Invalid message text." };
  }

  const resolved = resolveBusyMode(requested, speakerOf(store));
  if (store.sendWhileBusy) {
    void store.sendWhileBusy({
      mode: resolved.mode === "steer" ? "steer" : "queue",
      text: clean,
      ...(targets ? { targets } : {}),
      ...(root ? { threadId: root } : {}),
    });
    return { ok: true, mode: resolved.mode, fallback: resolved.fallback, reason: resolved.reason };
  }

  // Demo / in-memory: mirror the server append without writing transcript kinds.
  if (resolved.mode === "steer") return steerLocal(store, clean, resolved.fallback, resolved.reason);
  return enqueueLocal(store, clean, targets ?? null, root, resolved.fallback, resolved.reason);
}

function enqueueLocal(
  store: RoomStore,
  text: string,
  targets: string[] | null,
  threadId: string | undefined,
  fallback: boolean,
  reason: string | null,
): SendHumanResult {
  const turn = store.getSnapshot().turn;
  const id = Math.random().toString(36).slice(2, 12);
  const item: QueuedHuman = {
    id,
    text,
    authorUid: "local",
    ts: Date.now(),
    ...(targets ? { targets } : {}),
    ...(threadId ? { threadId } : {}),
  };
  const next = appendQueuedHuman(turn.queuedHuman, item);
  if (!next.ok) return { ok: false, error: next.error };
  store.setTurn({ queuedHuman: next.queue });
  return { ok: true, mode: "queue", fallback, reason };
}

function steerLocal(store: RoomStore, text: string, fallback: boolean, reason: string | null): SendHumanResult {
  const turn = store.getSnapshot().turn;
  const note: SteerNote = { id: Math.random().toString(36).slice(2, 12), text, authorUid: "local", ts: Date.now() };
  const next = appendSteerNote(turn.steers, note);
  if (!next.ok) return { ok: false, error: next.error };
  store.setTurn({ steers: next.steers });
  return { ok: true, mode: "steer", fallback, reason };
}

/**
 * « Interrompre » : on rend la main à Admin et on change d'epoch, ce qui périme toute étape de Maestro en cours
 * côté serveur (elle s'arrête sans rien écrire) et refuse la réponse tardive d'un bot.
 * Hosted/local: the system note is written by the interruptRoom callable, not by the browser.
 */
export function interruptRoom(store: RoomStore) {
  store.interruptTurn();
}

/**
 * Admin tranche une carte proposée par Maestro : « validated » dépose la décision en mémoire (texte éventuellement
 * retouché), « rejected » l'écarte. Une carte déjà tranchée ne change plus.
 */
export function resolveProposal(store: RoomStore, id: string, verdict: "validated" | "rejected", editedText?: string) {
  const card = store.getSnapshot().messages.find((m) => m.id === id);
  if (!card || card.kind !== "proposal" || card.status !== "pending") return;
  const text = editedText?.trim() || card.text;
  store.updateMessage(id, { status: verdict, text });
  // Une carte de branchement n'est pas une décision à retenir.
  if (verdict === "validated" && !card.setup) store.addFact({ text: `Décision : ${text}`, source: `${HUMAN.name} (validé)`, kind: "decision" });
}

/**
 * Admin répond à une carte-question de Maestro : la réponse part dans le salon comme un message d'Admin, la carte est
 * close, et rien n'entre en mémoire (une réponse n'est pas une décision validée).
 */
export function answerProposal(
  store: RoomStore,
  id: string,
  answer: string,
  send: (text: string) => void = (t) => void sendHumanMessage(store, t),
) {
  const card = store.getSnapshot().messages.find((m) => m.id === id);
  const text = answer.trim();
  if (!card || card.kind !== "proposal" || card.status !== "pending" || !text) return;
  store.updateMessage(id, { status: "validated" });
  send(text);
}
