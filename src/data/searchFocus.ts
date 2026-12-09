/**
 * Pending scroll target when a search hit opens another room.
 * Salon remounts per room (`key={room.id}`), so the id cannot live only in React state.
 */

let pending: { roomId: string; messageId: string } | null = null;

export function setPendingSearchFocus(roomId: string, messageId: string): void {
  pending = { roomId, messageId };
}

export function takePendingSearchFocus(roomId: string): string | null {
  if (!pending || pending.roomId !== roomId) return null;
  const id = pending.messageId;
  pending = null;
  return id;
}

export function clearPendingSearchFocus(): void {
  pending = null;
}
