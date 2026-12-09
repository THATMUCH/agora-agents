import { AGENT_NAME } from "../config";
import { HUMAN } from "./agents";
import { takeAddressedBotIds } from "./agentMentions";
import type { RoomStore } from "./store";

/**
 * Admin écrit dans le salon. Maestro (côté serveur) réagit à ce message : le navigateur ne pilote plus rien.
 * Optional `threadId` starts or continues a reply thread under that root message (bots cannot invent one).
 */
export function sendHumanMessage(store: RoomStore, text: string, threadId?: string) {
  const targets = takeAddressedBotIds();
  const clean = text.trim();
  if (!clean) return;
  const root = threadId?.trim();
  store.postMessage({
    authorId: "human",
    kind: "text",
    text: clean,
    ...(targets ? { targets } : {}),
    ...(root ? { threadId: root } : {}),
  });
}

/**
 * « Interrompre » : on rend la main à Admin et on change d'epoch, ce qui périme toute étape de Maestro en cours
 * côté serveur (elle s'arrête sans rien écrire) et refuse la réponse tardive d'un bot.
 */
export function interruptRoom(store: RoomStore) {
  const t = store.getSnapshot().turn;
  if (t.state === "idle" || t.state === "waiting_human") return;
  store.setTurn({ state: "waiting_human", speakerId: null, instruction: null, epoch: (t.epoch ?? 0) + 1 });
  store.postMessage({ authorId: "orchestrator", kind: "system", text: `${AGENT_NAME} · tour interrompu, la main est à ${HUMAN.name}.` });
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
export function answerProposal(store: RoomStore, id: string, answer: string, send: (text: string) => void = (t) => sendHumanMessage(store, t)) {
  const card = store.getSnapshot().messages.find((m) => m.id === id);
  const text = answer.trim();
  if (!card || card.kind !== "proposal" || card.status !== "pending" || !text) return;
  store.updateMessage(id, { status: "validated" });
  send(text);
}
