import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanCreatedRoomName, cleanInvitedBots } from "./roomDraft.js";

test("a room name is trimmed the same way as the interface", () => {
  assert.equal(cleanCreatedRoomName("  #  Bilan   du soir  "), "Bilan du soir");
  assert.equal(cleanCreatedRoomName("#"), null);
  assert.equal(cleanCreatedRoomName("   "), null);
  assert.equal(cleanCreatedRoomName(12), null);
  assert.equal(cleanCreatedRoomName("a".repeat(80))?.length, 60);
});

test("invited bots are a short list of ids, or no list", () => {
  assert.deepEqual(cleanInvitedBots(undefined), { ok: true, botIds: undefined });
  assert.deepEqual(cleanInvitedBots(null), { ok: true, botIds: undefined });
  assert.deepEqual(cleanInvitedBots(["atlas", "muse-code"]), { ok: true, botIds: ["atlas", "muse-code"] });
  assert.deepEqual(cleanInvitedBots([]), { ok: true, botIds: [] });
  assert.equal(cleanInvitedBots(["bad id"]).ok, false);
  assert.equal(cleanInvitedBots(["ok", 1]).ok, false);
  assert.equal(cleanInvitedBots(new Array(41).fill("atlas")).ok, false);
});
