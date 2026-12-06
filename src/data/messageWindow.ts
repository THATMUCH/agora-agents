import type { Message } from "../types";

/** Nombre de messages gardés à l'écran : les plus récents du salon. */
export const MESSAGE_WINDOW = 200;

/**
 * Firestore renvoie les messages du plus récent au plus ancien (tri décroissant, limité à MESSAGE_WINDOW) ;
 * l'interface les veut dans l'ordre chronologique. À égalité de date, l'ordre d'origine est conservé.
 */
export function newestFirstToChronological(messages: Message[]): Message[] {
  return [...messages].reverse();
}

/** Taille de la fenêtre après un clic sur « Charger les messages plus anciens » : une page de plus. */
export const nextMessageLimit = (limit: number): number => limit + MESSAGE_WINDOW;

/** Une fenêtre pleine veut dire qu'il y a peut-être des messages plus anciens ; une fenêtre qui n'est pas pleine, qu'on a tout. */
export const hasMoreMessages = (loaded: number, limit: number): boolean => loaded >= limit;

/** Ajoute des messages plus anciens en tête, sans doublon, dans l'ordre chronologique. */
export function prependOlderMessages(current: Message[], older: Message[]): Message[] {
  const known = new Set(current.map((m) => m.id));
  const fresh = older.filter((m) => !known.has(m.id));
  return [...fresh, ...current].sort((a, b) => a.ts - b.ts);
}
