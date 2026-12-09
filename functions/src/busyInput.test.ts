import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_QUEUED_HUMAN,
  appendQueuedHuman,
  cleanQueuedHuman,
  cleanSteerNotes,
  humanSteerPayload,
  normalizeBusyInputDefault,
  resolveBusyMode,
} from "./busyInput.js";

test("normalizeBusyInputDefault: omit and unknown mean interrupt", () => {
  assert.equal(normalizeBusyInputDefault(undefined), "interrupt");
  assert.equal(normalizeBusyInputDefault(""), "interrupt");
  assert.equal(normalizeBusyInputDefault("nope"), "interrupt");
  assert.equal(normalizeBusyInputDefault("queue"), "queue");
  assert.equal(normalizeBusyInputDefault("steer"), "steer");
});

test("resolveBusyMode: API bots and Maestro fall back to queue", () => {
  assert.deepEqual(resolveBusyMode("interrupt", { id: "atlas", mode: "mcp" }), { mode: "interrupt", fallback: false, reason: null });
  assert.equal(resolveBusyMode("steer", { id: "atlas", mode: "mcp" }).mode, "steer");
  assert.equal(resolveBusyMode("steer", { id: "atlas", mode: "api" }).mode, "queue");
  assert.equal(resolveBusyMode("steer", { id: "atlas", mode: "api" }).fallback, true);
  assert.equal(resolveBusyMode("steer", { id: "orchestrator", mode: "driven" }).mode, "queue");
  assert.equal(resolveBusyMode("steer", { id: null, mode: null }).mode, "queue");
});

test("appendQueuedHuman respects the documented cap", () => {
  const base = Array.from({ length: MAX_QUEUED_HUMAN }, (_, i) => ({ id: `q${i}`, text: `t${i}`, ts: i }));
  assert.equal(appendQueuedHuman(base, { id: "extra", text: "x", ts: 99 }).ok, false);
  const one = appendQueuedHuman([], { id: "a", text: "hi", ts: 1 });
  assert.equal(one.ok, true);
  if (one.ok) assert.equal(one.queue.length, 1);
});

test("clean helpers drop bad shapes", () => {
  assert.deepEqual(cleanQueuedHuman([{ id: "a", text: "ok", ts: 1 }, { id: "", text: "x" }, null]), [{ id: "a", text: "ok", ts: 1 }]);
  assert.deepEqual(cleanSteerNotes([{ id: "s", text: "note", ts: 2 }, { text: "no-id" }]), [{ id: "s", text: "note", ts: 2 }]);
  assert.deepEqual(humanSteerPayload([{ id: "s", text: "also handle leap years", ts: 3 }]), [{ from: "human", text: "also handle leap years", ts: 3 }]);
});
