import assert from "node:assert/strict";
import { test } from "node:test";
import { DeliveryCache } from "./deliveryCache.js";

test("accepts an id once and rejects the replay", () => {
  let now = 1_000_000;
  const cache = new DeliveryCache(60_000, () => now);
  assert.equal(cache.seen("abc"), false);
  assert.equal(cache.seen("abc"), true);
});

test("ids from different routines stay distinct", () => {
  const cache = new DeliveryCache(60_000, () => 1_000_000);
  assert.equal(cache.seen("routine-a:abc"), false);
  assert.equal(cache.seen("routine-b:abc"), false);
});

test("forgets an id after the ttl, using the injected clock", () => {
  let now = 1_000_000;
  const cache = new DeliveryCache(60_000, () => now);
  cache.seen("abc");
  now += 61_000;
  assert.equal(cache.seen("abc"), false);
});

test("evicts expired entries instead of keeping them forever", () => {
  let now = 1_000_000;
  const cache = new DeliveryCache(1_000, () => now);
  for (let i = 0; i < 1000; i++) cache.seen(`id-${i}`);
  now += 2_000;
  cache.seen("trigger-eviction");
  assert.ok(cache.size < 10);
});
