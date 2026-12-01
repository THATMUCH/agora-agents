/** Same bound as `src/data/roomName.ts` and `firestore.rules`. */
export const MAX_ROOM_NAME = 60;

const BOT_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Trimmed room name, or null when the value cannot be a room name. */
export function cleanCreatedRoomName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ").replace(/^#\s*/, "").slice(0, MAX_ROOM_NAME);
  return name || null;
}

/** Same sentence as `roomNameError` in `src/data/roomName.ts`. */
export const DUPLICATE_ROOM_MESSAGE = "Un autre salon porte déjà ce nom.";

/**
 * True when `candidate` matches an existing room after the same cleaning as rename:
 * trimmed, collapsed spaces, leading # removed, compared without case.
 */
export function roomNameTaken(candidate: string, existingNames: readonly unknown[]): boolean {
  const name = cleanCreatedRoomName(candidate);
  if (!name) return false;
  const key = name.toLowerCase();
  return existingNames.some((raw) => {
    const other = cleanCreatedRoomName(raw);
    return other !== null && other.toLowerCase() === key;
  });
}

export interface InvitedBots {
  ok: true;
  /** Absent when the caller did not send a list (the room then admits every bot of the account). */
  botIds: string[] | undefined;
}

/** Accept a short list of bot ids, or no list. Anything else is refused. */
export function cleanInvitedBots(raw: unknown): InvitedBots | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, botIds: undefined };
  if (!Array.isArray(raw) || raw.length > 40) return { ok: false };
  if (!raw.every((id) => typeof id === "string" && BOT_ID.test(id))) return { ok: false };
  return { ok: true, botIds: [...raw] };
}
