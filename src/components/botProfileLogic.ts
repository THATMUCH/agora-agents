import type { Agent, MemoryFact, Message, Skill } from "../types";
import { normalizeText } from "./skillsLogic";

/** Bornes du serveur pour un nom de bot (voir renameBot côté fonctions : au moins 2 caractères). */
export const MIN_BOT_NAME = 2;
export const MAX_BOT_NAME = 40;
export const MAX_BOT_SUBTITLE = 80;

/** Seuls les bots MCP ont une fiche gérable (renommer / retirer / tester) ; Maestro est l'animatrice du salon. */
export const isManageableBot = (agent: Agent): boolean => agent.mode === "mcp" || agent.mode === "api";

export interface BotRenameDraft {
  name: string;
  subtitle: string;
}

export interface BotRenameErrors {
  name?: string;
  subtitle?: string;
}

/**
 * Valide un renommage avant l'appel serveur (`botsApi.renameBot`, qui reste la source de vérité :
 * nom réservé, déjà pris sur le compte…). Garder son propre nom est permis, comme côté serveur.
 */
export function validateBotRename(draft: BotRenameDraft, agents: Agent[], selfId: string): BotRenameErrors {
  const errors: BotRenameErrors = {};
  const name = draft.name.trim().replace(/\s+/g, " ");
  if (name.length < MIN_BOT_NAME) {
    errors.name = `Le nom doit faire au moins ${MIN_BOT_NAME} caractères.`;
  } else if (name.length > MAX_BOT_NAME) {
    errors.name = `Le nom est limité à ${MAX_BOT_NAME} caractères.`;
  } else if (agents.some((a) => a.id !== selfId && normalizeText(a.name) === normalizeText(name))) {
    errors.name = "Un autre agent du salon porte déjà ce nom.";
  }
  if (draft.subtitle.trim().length > MAX_BOT_SUBTITLE) {
    errors.subtitle = `Le rôle est limité à ${MAX_BOT_SUBTITLE} caractères.`;
  }
  return errors;
}

export const hasRenameErrors = (errors: BotRenameErrors): boolean => Object.keys(errors).length > 0;

/** Valeurs à envoyer au serveur : nom nettoyé, rôle inchangé si le champ est laissé vide. */
export function cleanBotRename(draft: BotRenameDraft): { name: string; subtitle?: string } {
  const subtitle = draft.subtitle.trim().replace(/\s+/g, " ");
  return { name: draft.name.trim().replace(/\s+/g, " "), ...(subtitle ? { subtitle } : {}) };
}

export interface BotActivity {
  /** Messages texte de ce bot dans CE salon (les autres salons ne sont pas connus de l'interface). */
  messageCount: number;
  lastMessage: Message | null;
  firstMessageTs: number | null;
  /** Faits déposés sous son nom actuel (`MemoryFact.source` est un nom affiché, pas un identifiant). */
  facts: MemoryFact[];
  skills: Skill[];
  /** Nombre d'étiquettes d'actions jointes à ses messages (branche, fichier, vérification…). */
  chipCount: number;
}

/** Activité réelle d'un bot dans le salon courant, calculée uniquement depuis le RoomState. Ne modifie rien. */
export function botActivity(bot: Agent, messages: Message[], memory: MemoryFact[], skills: Skill[]): BotActivity {
  const mine = messages.filter((m) => m.authorId === bot.id && m.kind === "text");
  const sorted = [...mine].sort((a, b) => a.ts - b.ts);
  return {
    messageCount: mine.length,
    lastMessage: sorted[sorted.length - 1] ?? null,
    firstMessageTs: sorted[0]?.ts ?? null,
    facts: memory.filter((f) => f.source === bot.name),
    skills: skills.filter((s) => s.owner === bot.id),
    chipCount: mine.reduce((total, m) => total + (m.chips?.length ?? 0), 0),
  };
}

/** Date lisible en français pour la fiche ; jamais de date inventée quand il n'y en a pas. */
export function formatBotDate(ts: number | null): string {
  if (!ts) return "jamais";
  return new Date(ts).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
}
