import { describe, expect, it } from "vitest";
import { partitionRooms, selectableRooms } from "./roomLifecycle";
import type { RoomInfo } from "./rooms";

const room = (id: string, archivedAt: number | null = null): RoomInfo => ({
  id,
  name: id,
  createdAt: 1,
  description: "",
  tag: "",
  project: "",
  archivedAt,
});

describe("partitionRooms", () => {
  it("keeps active rooms in creation order and archives newest-first", () => {
    const rooms = [room("a"), room("b", 200), room("c"), room("d", 500)];
    expect(partitionRooms(rooms)).toEqual({
      active: [room("a"), room("c")],
      archived: [room("d", 500), room("b", 200)],
    });
    expect(selectableRooms(rooms).map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("treats a missing or zero archivedAt as active", () => {
    expect(partitionRooms([room("x", null), room("y", 0)]).active.map((r) => r.id)).toEqual(["x", "y"]);
  });
});
