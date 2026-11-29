/** Query parameter that names the open room. The value is checked before it is used. */
export const ROOM_PARAM = "room";

/** localStorage key for the last room this browser opened. */
export const ROOM_STORAGE_KEY = "agora.room";

/**
 * A room document id. Same shape as `safeRoomId` in `functions/src/sharedBoard.ts`:
 * one leading letter or digit, then letters, digits, `_` or `-`, at most 121 characters.
 * Slashes, dots, spaces and parent segments never match.
 */
const ROOM_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}$/;

export function isRoomId(raw: unknown): raw is string {
  return typeof raw === "string" && ROOM_ID.test(raw);
}

export interface RoomRef {
  id: string;
  /** False when the room exists but this user cannot open it. */
  member: boolean;
}

export type RoomDecision = {
  id: string | null;
  reason: "open" | "default" | "missing" | "forbidden" | "invalid";
};

/**
 * Room to show on load. `requested` comes from the URL or from storage and is not trusted.
 * It is opened only when it is a well-formed id, the room exists, and the user is a member.
 * Anything else falls back to the first room the user belongs to (the default view).
 */
export function roomToOpen(requested: unknown, rooms: readonly RoomRef[]): RoomDecision {
  const fallback = rooms.find((room) => room.member)?.id ?? null;
  if (requested === null || requested === undefined) return { id: fallback, reason: "default" };
  if (!isRoomId(requested)) return { id: fallback, reason: "invalid" };
  const room = rooms.find((item) => item.id === requested);
  if (!room) return { id: fallback, reason: "missing" };
  if (!room.member) return { id: fallback, reason: "forbidden" };
  return { id: room.id, reason: "open" };
}

/**
 * The URL wins when it names a room. Storage is used only when the URL has no `room` parameter.
 * An invalid, missing or forbidden id is not replaced with the other copy: the caller falls back.
 */
export function restoreSelectedRoom(search: string, stored: string | null, rooms: readonly RoomRef[]): RoomDecision {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.has(ROOM_PARAM)) return roomToOpen(params.get(ROOM_PARAM), rooms);
  return roomToOpen(stored, rooms);
}

/** Next query string and storage value for a room the user actually opened. An invalid id is dropped. */
export function rememberRoom(location: { search: string }, roomId: string | null): { search: string; stored: string | null } {
  const params = new URLSearchParams(location.search.startsWith("?") ? location.search.slice(1) : location.search);
  if (!isRoomId(roomId)) {
    params.delete(ROOM_PARAM);
    const query = params.toString();
    return { search: query ? `?${query}` : "", stored: null };
  }
  params.set(ROOM_PARAM, roomId);
  const query = params.toString();
  return { search: query ? `?${query}` : "", stored: roomId };
}
