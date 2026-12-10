import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_BUSY_NOTE_TEXT,
  MAX_QUEUED_HUMAN,
  MAX_STEER_NOTES,
  appendQueuedHuman,
  appendSteerNote,
  cleanBusyText,
  cleanQueuedHuman,
  cleanSteerNotes,
  humanSteerPayload,
  normalizeBusyInputDefault,
  resolveBusyMode,
  turnIsBusy,
} from "./busyInput.js";

const item = (id: string, text = "hi", authorUid = "alice", ts = 1) => ({ id, text, authorUid, ts });

test("normalizeBusyInputDefault: omit and unknown mean interrupt", () => {
  assert.equal(normalizeBusyInputDefault(undefined), "interrupt");
  assert.equal(normalizeBusyInputDefault(""), "interrupt");
  assert.equal(normalizeBusyInputDefault("nope"), "interrupt");
  assert.equal(normalizeBusyInputDefault("queue"), "queue");
  assert.equal(normalizeBusyInputDefault("steer"), "steer");
});

test("turnIsBusy: waiting_bot and summarizing only", () => {
  assert.equal(turnIsBusy({ state: "waiting_bot" }), true);
  assert.equal(turnIsBusy({ state: "summarizing" }), true);
  assert.equal(turnIsBusy({ state: "waiting_human" }), false);
  assert.equal(turnIsBusy({ state: "idle" }), false);
  assert.equal(turnIsBusy(null), false);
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
  const base = Array.from({ length: MAX_QUEUED_HUMAN }, (_, i) => item(`q${i}`, `t${i}`, "alice", i));
  assert.equal(appendQueuedHuman(base, item("extra", "x", "alice", 99)).ok, false);
  const one = appendQueuedHuman([], item("a"));
  assert.equal(one.ok, true);
  if (one.ok) assert.equal(one.queue.length, 1);
});

test("appendSteerNote respects the steer cap", () => {
  const base = Array.from({ length: MAX_STEER_NOTES }, (_, i) => item(`s${i}`, `n${i}`, "alice", i));
  assert.equal(appendSteerNote(base, item("extra", "x")).ok, false);
  const one = appendSteerNote([], item("s"));
  assert.equal(one.ok, true);
  if (one.ok) assert.equal(one.steers.length, 1);
});

test("clean helpers keep authorUid, drop bad shapes, and truncate steers", () => {
  assert.deepEqual(
    cleanQueuedHuman([item("a", "ok"), { id: "", text: "x", authorUid: "alice" }, null, { id: "b", text: "no-uid", ts: 1 }]),
    [item("a", "ok")],
  );
  assert.deepEqual(
    cleanQueuedHuman([{ id: "t", text: "reply", authorUid: "alice", ts: 1, threadId: "root1", targets: ["atlas"] }]),
    [{ id: "t", text: "reply", authorUid: "alice", ts: 1, threadId: "root1", targets: ["atlas"] }],
  );
  const many = Array.from({ length: MAX_STEER_NOTES + 3 }, (_, i) => item(`s${i}`, `n${i}`));
  assert.equal(cleanSteerNotes(many).length, MAX_STEER_NOTES);
  assert.deepEqual(cleanSteerNotes([item("s", "note"), { text: "no-id" }]), [item("s", "note")]);
  assert.deepEqual(humanSteerPayload([item("s", "also handle leap years", "alice", 3)]), [
    { from: "human", text: "also handle leap years", ts: 3 },
  ]);
});

test("cleanBusyText refuses empty, overlong, and secret-looking text", () => {
  assert.equal(cleanBusyText("  hi  ", () => false).ok, true);
  assert.equal(cleanBusyText("", () => false).ok, false);
  assert.equal(cleanBusyText("x".repeat(MAX_BUSY_NOTE_TEXT + 1), () => false).ok, false);
  assert.equal(cleanBusyText("x".repeat(MAX_BUSY_NOTE_TEXT), () => false).ok, true);
  assert.equal(cleanBusyText("sk-secret", () => true).ok, false);
});
