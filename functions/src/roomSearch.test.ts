import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canSearchRoom,
  cleanSearchFilters,
  ftsMatchQuery,
  indexableRows,
  makeSnippet,
  roomsVisibleForSearch,
  searchLoadedContent,
  textMatchesQuery,
} from "./roomSearch.js";

describe("room search access", () => {
  it("never treats a foreign room as searchable", () => {
    assert.equal(canSearchRoom("alice", { ownerUid: "bob" }), false);
    assert.equal(canSearchRoom("alice", { ownerUid: "bob", memberUids: ["carol"] }), false);
    assert.equal(canSearchRoom("alice", { ownerUid: "alice" }), true);
    assert.equal(canSearchRoom("alice", { ownerUid: "bob", memberUids: ["alice"] }), true);
  });

  it("hides archived rooms unless asked", () => {
    const rooms = [
      { id: "a", data: { ownerUid: "alice", name: "A" } },
      { id: "b", data: { ownerUid: "alice", name: "B", archivedAt: 100 } },
      { id: "c", data: { ownerUid: "bob", name: "C" } },
    ];
    assert.deepEqual(
      roomsVisibleForSearch("alice", rooms).map((r) => r.id),
      ["a"],
    );
    assert.deepEqual(
      roomsVisibleForSearch("alice", rooms, true).map((r) => r.id),
      ["a", "b"],
    );
  });
});

describe("ftsMatchQuery", () => {
  it("builds word, phrase and @mention queries", () => {
    assert.equal(ftsMatchQuery("retry"), '"retry"');
    assert.equal(ftsMatchQuery('"retry policy"'), '"retry policy"');
    assert.equal(ftsMatchQuery("@Atlas"), '"Atlas"');
    assert.equal(ftsMatchQuery("hello @Atlas"), '"hello" "Atlas"');
    assert.equal(ftsMatchQuery("   "), null);
  });
});

describe("indexableRows", () => {
  it("indexes messages, memory and approvals, and skips secret-like text", () => {
    assert.equal(indexableRows("rooms/r1/messages/m1", { authorId: "human", kind: "text", text: "retry policy", ts: 1 }).length, 1);
    assert.equal(indexableRows("rooms/r1/messages/m2", { authorId: "human", kind: "text", text: "sk-abcdefghijklmnopqrstuvwxyz", ts: 1 }).length, 0);
    assert.equal(indexableRows("bot_secrets/x", { ciphertext: "nope" }).length, 0);
    const decision = indexableRows("rooms/r1/messages/p1", { authorId: "orchestrator", kind: "proposal", text: "Ship it", status: "validated", ts: 2 });
    assert.equal(decision[0]?.kind, "decision");
  });
});

describe("searchLoadedContent", () => {
  it("returns only hits from rooms the caller can see", () => {
    const access = [
      { id: "mine", data: { ownerUid: "alice" } },
      { id: "theirs", data: { ownerUid: "bob" } },
    ];
    const loaded = [
      {
        roomId: "mine",
        roomName: "Mine",
        messages: [{ id: "1", authorId: "human", text: "retry policy here", ts: 10 }],
      },
      {
        roomId: "theirs",
        roomName: "Secret",
        messages: [{ id: "2", authorId: "human", text: "retry policy secret room", ts: 11 }],
      },
    ];
    const result = searchLoadedContent("alice", loaded, { query: "retry" }, access);
    assert.equal(result.mode, "clientLimited");
    assert.equal(result.hits.length, 1);
    assert.equal(result.hits[0]?.roomId, "mine");
  });

  it("matches a phrase and an @mention in the loaded window", () => {
    const access = [{ id: "r", data: { ownerUid: "alice" } }];
    const loaded = [
      {
        roomId: "r",
        roomName: "Room",
        messages: [
          { id: "1", authorId: "human", text: "Please ask @Atlas about the retry policy", ts: 1 },
          { id: "2", authorId: "human", text: "unrelated", ts: 2 },
        ],
      },
    ];
    assert.equal(searchLoadedContent("alice", loaded, { query: '"retry policy"' }, access).hits.length, 1);
    assert.equal(searchLoadedContent("alice", loaded, { query: "@Atlas" }, access).hits[0]?.docId, "1");
  });
});

describe("helpers", () => {
  it("cleans filters and builds snippets", () => {
    assert.equal(cleanSearchFilters({ query: "  " }), null);
    assert.equal(cleanSearchFilters({ query: "x", limit: 999 })?.limit, 100);
    assert.equal(textMatchesQuery("Hello @Atlas", "@Atlas"), true);
    assert.match(makeSnippet("aaa retry policy bbb", "retry"), /retry/);
  });
});
