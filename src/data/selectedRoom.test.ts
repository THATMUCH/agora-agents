import { describe, expect, it } from "vitest";
import { isRoomId, rememberRoom, restoreSelectedRoom, ROOM_STORAGE_KEY } from "./selectedRoom";

const rooms = [
  { id: "general", member: true },
  { id: "other", member: true },
  { id: "private", member: false },
];

describe("selected room", () => {
  it("reopens an existing room the user belongs to", () => {
    expect(restoreSelectedRoom("?room=general", "other", rooms)).toEqual({ id: "general", reason: "open" });
    expect(restoreSelectedRoom("", "other", rooms)).toEqual({ id: "other", reason: "open" });
  });

  it("falls back when the id is missing", () => {
    const decision = restoreSelectedRoom("?room=gone", "other", rooms);
    expect(decision).toEqual({ id: "general", reason: "missing" });
    expect(decision.id).not.toBe("gone");
  });

  it("falls back when the room exists but the user is not a member", () => {
    const decision = restoreSelectedRoom("?room=private", "other", rooms);
    expect(decision).toEqual({ id: "general", reason: "forbidden" });
    expect(decision.id).not.toBe("private");
  });

  it("never trusts an id that is not a room id", () => {
    for (const raw of ["../private", "general/messages", "room id", "a".repeat(200), "", "private?x=1"]) {
      expect(isRoomId(raw)).toBe(false);
      const decision = restoreSelectedRoom(`?room=${encodeURIComponent(raw)}`, "other", rooms);
      expect(decision.reason).toBe("invalid");
      expect(decision.id).toBe("general");
      expect(decision.id).not.toBe(raw);
    }
    expect(restoreSelectedRoom("?tab=skills", "../x", rooms)).toEqual({ id: "general", reason: "invalid" });
  });

  it("keeps a valid id in the query and in storage, and drops anything else", () => {
    expect(ROOM_STORAGE_KEY).toBe("agora.room");
    expect(rememberRoom({ search: "?tab=skills" }, "general")).toEqual({
      search: "?tab=skills&room=general",
      stored: "general",
    });
    expect(rememberRoom({ search: "?room=private&tab=skills" }, "other")).toEqual({
      search: "?room=other&tab=skills",
      stored: "other",
    });
    expect(rememberRoom({ search: "?room=../x&tab=skills" }, null)).toEqual({
      search: "?tab=skills",
      stored: null,
    });
    expect(rememberRoom({ search: "" }, "../x")).toEqual({ search: "", stored: null });
  });
});