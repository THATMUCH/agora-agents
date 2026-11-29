import type { RoomInfo } from "./rooms";

/** Split the owner's rooms into the default list and the archive shelf. */
export function partitionRooms(rooms: readonly RoomInfo[]): { active: RoomInfo[]; archived: RoomInfo[] } {
  const active: RoomInfo[] = [];
  const archived: RoomInfo[] = [];
  for (const room of rooms) {
    if (room.archivedAt) archived.push(room);
    else active.push(room);
  }
  return {
    active,
    archived: archived.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
  };
}

/** Rooms the picker should open by default: active first, then none. */
export function selectableRooms(rooms: readonly RoomInfo[]): RoomInfo[] {
  return partitionRooms(rooms).active;
}
