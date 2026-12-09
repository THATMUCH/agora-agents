import { describe, expect, it } from "vitest";
import { emptyBoard } from "./sharedBoard";
import { loadedContentFromRoom, runRoomSearch } from "./roomSearch";
import type { RoomState } from "../types";
import { ORCHESTRATOR } from "./agents";

const baseState = (): RoomState => ({
  context: { objective: "", rules: [], roles: {}, updatedAt: 0, updatedBy: "" },
  shared: { ...emptyBoard(), note: "Loaded note about widgets" },
  agents: [ORCHESTRATOR],
  accountBots: [],
  roomBotIds: null,
  messages: [
    { id: "m1", authorId: "human", kind: "text", text: "Ask @Atlas about the retry policy", ts: 1 },
    { id: "m2", authorId: "human", kind: "text", text: "something else", ts: 2 },
  ],
  memory: [{ id: "f1", text: "Decision: use exponential retry", source: "Maestro", ts: 3, kind: "decision" }],
  skills: [],
  tasks: [],
  approvals: [],
  presence: {},
  turn: { state: "idle", speakerId: null, turnsSinceHuman: 0 },
});

describe("loadedContentFromRoom / client search", () => {
  it("searches only the loaded window and reports clientLimited mode", async () => {
    const state = baseState();
    const loaded = [loadedContentFromRoom("r1", "Room", state)];
    const rooms = [{ id: "r1", name: "Room", ownerUid: "alice" }];
    const result = await runRoomSearch({
      uid: "alice",
      rooms,
      loaded,
      filters: { query: "retry" },
      mode: "demo",
    });
    expect(result.mode).toBe("clientLimited");
    expect(result.hits.map((h) => h.docId).sort()).toEqual(["f1", "m1"]);
  });

  it("never returns a foreign room from the loaded payload", async () => {
    const state = baseState();
    const loaded = [
      loadedContentFromRoom("mine", "Mine", state),
      {
        ...loadedContentFromRoom("theirs", "Theirs", state),
        roomId: "theirs",
        roomName: "Theirs",
      },
    ];
    const result = await runRoomSearch({
      uid: "alice",
      rooms: [{ id: "mine", name: "Mine", ownerUid: "alice" }],
      loaded,
      filters: { query: "retry" },
      mode: "cloud",
    });
    expect(result.hits.every((h) => h.roomId === "mine")).toBe(true);
  });
});
