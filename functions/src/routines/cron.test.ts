import assert from "node:assert/strict";
import { test } from "node:test";
import { nextRunAfter, scheduleAction, validateCron } from "./cron.js";

const MONDAY_9 = Date.parse("2026-11-30T09:00:00.000Z");

test("rejects a cron expression the parser cannot read", () => {
  assert.throws(() => validateCron("not a cron"), /five, six, or seven/);
});

test("accepts a five-field weekday schedule", () => {
  assert.doesNotThrow(() => validateCron("0 9 * * 1-5"));
});

test("next run is the following weekday at 09:00 UTC", () => {
  const sundayNoon = Date.parse("2026-11-29T12:00:00.000Z");
  assert.equal(new Date(nextRunAfter("0 9 * * 1-5", sundayNoon, "UTC")).toISOString(), "2026-11-30T09:00:00.000Z");
});

test("a tick that lands on the scheduled instant waits for the one after it", () => {
  assert.equal(new Date(nextRunAfter("0 9 * * 1-5", MONDAY_9, "UTC")).toISOString(), "2026-12-01T09:00:00.000Z");
});

test("scheduleAction uses the injected clock: wait, fire inside the ttl, skip once it is stale", () => {
  const ttl = 15 * 60 * 1000;
  assert.equal(scheduleAction(MONDAY_9, MONDAY_9 - 1, ttl), "wait");
  assert.equal(scheduleAction(MONDAY_9, MONDAY_9, ttl), "fire");
  assert.equal(scheduleAction(MONDAY_9, MONDAY_9 + ttl, ttl), "fire");
  assert.equal(scheduleAction(MONDAY_9, MONDAY_9 + ttl + 1, ttl), "skip");
});
