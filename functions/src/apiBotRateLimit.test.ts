import assert from "node:assert/strict";
import { test } from "node:test";
import { allowListApiModels, resetListApiModelsLimit } from "./apiBotRateLimit.js";

test("listApiModels rate limit allows a burst then refuses", () => {
  resetListApiModelsLimit();
  const now = 1_000_000;
  for (let i = 0; i < 20; i++) {
    assert.equal(allowListApiModels("uid-a", now + i), true);
  }
  assert.equal(allowListApiModels("uid-a", now + 21), false);
  assert.equal(allowListApiModels("uid-b", now + 21), true);
  assert.equal(allowListApiModels("uid-a", now + 60_001), true);
});
