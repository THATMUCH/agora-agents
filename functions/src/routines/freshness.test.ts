import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTINE_STAMP, isExpiredTrigger } from "./freshness.js";

const evt = (stamp: Record<string, unknown> | undefined) => ({
  content: { text: "Morning standup.", ...(stamp ? { [ROUTINE_STAMP]: stamp } : {}) },
});

test("a routine message older than its ttl is expired", () => {
  const now = 1_000_000_000_000;
  assert.equal(isExpiredTrigger(evt({ fired_at: now - 7 * 3600_000, ttl_ms: 6 * 3600_000 }), now), true);
});

test("a routine message inside its ttl is kept", () => {
  const now = 1_000_000_000_000;
  assert.equal(isExpiredTrigger(evt({ fired_at: now - 3600_000, ttl_ms: 6 * 3600_000 }), now), false);
});

test("a routine message with no ttl does not expire", () => {
  const now = 1_000_000_000_000;
  assert.equal(isExpiredTrigger(evt({ fired_at: now - 30 * 86400_000 }), now), false);
});

test("a human message never expires", () => {
  assert.equal(isExpiredTrigger(evt(undefined), 1_000_000_000_000), false);
});

test("a malformed stamp is kept rather than dropped", () => {
  const now = 1_000_000_000_000;
  assert.equal(isExpiredTrigger(evt({ fired_at: "nope", ttl_ms: 1 }), now), false);
});
