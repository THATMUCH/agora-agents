import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanCreatedRoomName, cleanInvitedBots, DUPLICATE_ROOM_MESSAGE, roomNameTaken } from "./roomDraft.js";

test("a room name is trimmed the same way as the interface", () => {
  assert.equal(cleanCreatedRoomName("  #  Bilan   du soir  "), "Bilan du soir");
  assert.equal(cleanCreatedRoomName("#"), null);
  assert.equal(cleanCreatedRoomName("   "), null);
  assert.equal(cleanCreatedRoomName(12), null);
  assert.equal(cleanCreatedRoomName("a".repeat(80))?.length, 60);
});

test("creation rejects a duplicate with the same cleaning as a rename", () => {
  assert.equal(roomNameTaken("  # Dev.   logiciel ", ["Général", "dev. Logiciel"]), true);
  assert.equal(roomNameTaken("DEV. LOGICIEL", ["dev. Logiciel"]), true);
  assert.equal(roomNameTaken("général", ["Général"]), true);
  assert.equal(roomNameTaken("  #  Bilan   du soir ", ["Général"]), false);
  assert.equal(roomNameTaken("Alpha", ["Alpha 2"]), false);
  assert.equal(roomNameTaken("#", ["Général"]), false);
  assert.equal(roomNameTaken("Alpha", [12, null, "Beta"]), false);
  assert.equal(DUPLICATE_ROOM_MESSAGE, "Un autre salon porte déjà ce nom.");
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
