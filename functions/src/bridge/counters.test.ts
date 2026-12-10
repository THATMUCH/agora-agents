import assert from "node:assert/strict";
import { test } from "node:test";
import { asRoomBridge, defaultBridge } from "./model.js";

/**
 * Documents the contract for targeted bridge field updates: a concurrent
 * droppedCount bump must not resurrect enabled/allowlist from a stale snapshot.
 * The production helpers write only dotted paths / FieldValue.increment.
 */
test("spreading a stale bridge map would resurrect enabled — helpers must not do that", () => {
  const stale = { ...defaultBridge(), enabled: true, allowlist: ["1"], droppedCount: 3, hasToken: true, chatId: "-1" };
  const ownerCleared = { ...defaultBridge(), enabled: false, allowlist: [], droppedCount: 3, hasToken: false, chatId: "" };
  // Bad pattern (what we removed):
  const badWrite = { ...stale, droppedCount: stale.droppedCount + 1 };
  assert.equal(badWrite.enabled, true);
  assert.deepEqual(badWrite.allowlist, ["1"]);
  // Good pattern: only the counter changes on the live doc.
  const good = asRoomBridge({ ...ownerCleared, droppedCount: ownerCleared.droppedCount + 1 });
  assert.ok(good);
  assert.equal(good!.enabled, false);
  assert.deepEqual(good!.allowlist, []);
  assert.equal(good!.droppedCount, 4);
});
