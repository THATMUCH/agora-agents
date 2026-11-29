import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { namedRoomAccess } from "./firestoreGateway.js";

const ctx = { uid: "owner", botId: "atlas" };

describe("namedRoomAccess", () => {
  it("opens a room the bot belongs to", () => {
    assert.equal(namedRoomAccess({ ownerUid: "owner", botIds: ["atlas"] }, ctx), "open");
    assert.equal(namedRoomAccess({ ownerUid: "owner" }, ctx), "open");
  });

  it("marks an archived membership so callers refuse without falling back", () => {
    assert.equal(namedRoomAccess({ ownerUid: "owner", botIds: ["atlas"], archivedAt: 1000 }, ctx), "archived");
  });

  it("rejects foreign rooms and missing data", () => {
    assert.equal(namedRoomAccess({ ownerUid: "other", botIds: ["atlas"] }, ctx), "foreign");
    assert.equal(namedRoomAccess({ ownerUid: "owner", botIds: ["muse"] }, ctx), "foreign");
    assert.equal(namedRoomAccess(undefined, ctx), "foreign");
  });
});
