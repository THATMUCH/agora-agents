/** Same bound as `src/data/roomName.ts` and `firestore.rules`. */
export const MAX_ROOM_NAME = 60;

const BOT_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Trimmed room name, or null when the value cannot be a room name. */
export function cleanCreatedRoomName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ").replace(/^#\s*/, "").slice(0, MAX_ROOM_NAME);
  return name || null;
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
