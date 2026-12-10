import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isRoomActive, isRoomArchived, ROOM_SUBCOLLECTIONS, roomShareTokenHash } from "./roomsLifecycle.js";

describe("isRoomArchived / isRoomActive", () => {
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

  it("treats non-archived rooms as active", () => {
    assert.equal(isRoomActive({}), true);
    assert.equal(isRoomActive({ archivedAt: null }), true);
    assert.equal(isRoomActive({ archivedAt: 10 }), false);
    assert.equal(isRoomActive(null), false);
  });
});

describe("ROOM_SUBCOLLECTIONS", () => {
  it("lists every room subcollection that delete must clear", () => {
    assert.deepEqual([...ROOM_SUBCOLLECTIONS], ["messages", "memory", "skills", "tasks", "approvals", "questions", "presence"]);
  });
});

describe("roomShareTokenHash", () => {
  it("returns a 64-hex hash only", () => {
    const hash = "a".repeat(64);
    assert.equal(roomShareTokenHash({ share: { tokenHash: hash, enabled: true } }), hash);
    assert.equal(roomShareTokenHash({ share: { tokenHash: "short" } }), "");
    assert.equal(roomShareTokenHash({}), "");
  });
});
