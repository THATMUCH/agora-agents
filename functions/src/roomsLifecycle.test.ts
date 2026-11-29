import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isRoomArchived, ROOM_SUBCOLLECTIONS } from "./roomsLifecycle.js";

describe("isRoomArchived", () => {
  it("accepts a finite positive timestamp only", () => {
    assert.equal(isRoomArchived({ archivedAt: 1 }), true);
    assert.equal(isRoomArchived({ archivedAt: Date.now() }), true);
    assert.equal(isRoomArchived({}), false);
    assert.equal(isRoomArchived({ archivedAt: null }), false);
    assert.equal(isRoomArchived({ archivedAt: 0 }), false);
    assert.equal(isRoomArchived({ archivedAt: -1 }), false);
    assert.equal(isRoomArchived({ archivedAt: "1" }), false);
    assert.equal(isRoomArchived(null), false);
  });
});

describe("ROOM_SUBCOLLECTIONS", () => {
  it("lists every room subcollection that delete must clear", () => {
    assert.deepEqual([...ROOM_SUBCOLLECTIONS], ["messages", "memory", "skills", "tasks", "approvals", "questions", "presence"]);
  });
});
