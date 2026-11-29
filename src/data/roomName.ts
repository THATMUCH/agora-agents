/** Longueur maximale d'un nom de salon (la même limite que dans `firestore.rules`). */
export const MAX_ROOM_NAME = 60;

/** Nom nettoyé : espaces réduits, « # » de tête retiré, tronqué à MAX_ROOM_NAME. */
export const cleanRoomName = (raw: string) => raw.trim().replace(/\s+/g, " ").replace(/^#\s*/, "").slice(0, MAX_ROOM_NAME);

/** Message d'erreur lisible si le nom n'est pas acceptable, sinon null. Un autre salon du même nom (sans tenir compte de la casse) est refusé. */
export function roomNameError(raw: string, otherNames: string[] = []): string | null {
  const name = cleanRoomName(raw);
  if (!name) return "Donne un nom au salon.";
  if (otherNames.some((n) => cleanRoomName(n).toLowerCase() === name.toLowerCase())) return "Un autre salon porte déjà ce nom.";
  return null;
}

export type PreparedRoomName = { ok: true; name: string } | { ok: false; error: string };

/** Creation uses the same cleaning and duplicate rule as rename. */
export function prepareRoomCreation(raw: string, otherNames: string[] = []): PreparedRoomName {
  const error = roomNameError(raw, otherNames);
  if (error) return { ok: false, error };
  return { ok: true, name: cleanRoomName(raw) };
}
