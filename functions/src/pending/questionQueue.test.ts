import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clock } from "./approvalQueue.js";
import { QuestionQueue } from "./questionQueue.js";

const human = { kind: "human" as const, uid: "owner" };
const members = ["owner"];
const fields = [
  { name: "when", label: "When", type: "enum" as const, options: ["Thursday", "Friday"] },
  { name: "note", label: "Note", type: "string" as const, required: false },
];

function clock(start = 5_000): Clock & { advance(ms: number): void } {
  let now = start;
  let seq = 1;
  const timers = new Map<number, { at: number; fn: () => void; cleared: boolean }>();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = seq++;
      timers.set(id, { at: now + ms, fn, cleared: false });
      return id;
    },
    clearTimeout(handle) {
      const timer = timers.get(handle as number);
      if (timer) timer.cleared = true;
    },
    advance(ms) {
      now += ms;
      for (const timer of [...timers.values()].filter((item) => !item.cleared && item.at <= now)) {
        timer.cleared = true;
        timer.fn();
      }
    },
  };
}

const ask = (sessionId = "atlas") => ({
  roomId: "room1",
  sessionId,
  sessionKey: sessionId,
  agentId: "atlas",
  agentName: "Atlas",
  message: "Which day should we ship?",
  fields,
  requestedBy: "owner",
  expectedDeciders: ["owner"],
  timeoutMs: 1000,
});

test("a human member's answer must match the schema, and a second answer is ignored", async () => {
  const queue = new QuestionQueue(clock());
  const opened = queue.register(ask());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const bad = queue.answer("room1", opened.record.id, "accept", { when: "Monday" }, human, members);
  assert.equal(bad.ok, false);
  assert.equal(queue.get(opened.record.id)?.state, "pending");
  const good = queue.answer("room1", opened.record.id, "accept", { when: "Friday", note: "after lunch" }, human, members);
  assert.equal(good.ok, true);
  if (!good.ok || !("record" in good)) return;
  assert.deepEqual(good.record.content, { when: "Friday", note: "after lunch" });
  assert.deepEqual(await opened.result, { action: "accept", content: { when: "Friday", note: "after lunch" } });
  assert.equal(queue.answer("room1", opened.record.id, "decline", human, members).ok, false);
  assert.equal(queue.listPending().length, 0);
});

test("a bot cannot answer its own question, and a secret is not stored", () => {
  const queue = new QuestionQueue(clock());
  const opened = queue.register(ask());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const bot = queue.answer("room1", opened.record.id, "accept", { when: "Thursday" }, { kind: "bot", botId: "atlas" }, members);
  assert.equal(bot.ok, false);
  if (bot.ok) return;
  assert.match(bot.error, /own request/);
  const secret = queue.answer("room1", opened.record.id, "accept", { when: "Thursday", note: "sk-" + "a".repeat(24) }, human, members);
  assert.equal(secret.ok, false);
  assert.equal(queue.get(opened.record.id)?.content, undefined);
  assert.equal(queue.get(opened.record.id)?.state, "pending");
});

test("timeout cancels the question with no answer, and a late accept does not fill one in", async () => {
  const time = clock();
  const queue = new QuestionQueue(time);
  const opened = queue.register(ask());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  time.advance(1000);
  assert.deepEqual(await opened.result, { action: "cancel", reason: "timeout" });
  const late = queue.answer("room1", opened.record.id, "accept", { when: "Thursday" }, human, members);
  assert.equal(late.ok, false);
  assert.equal(queue.get(opened.record.id)?.content, undefined);
  assert.equal(queue.get(opened.record.id)?.state, "cancelled");
});

test("cancelling a session or an abort drops the question", async () => {
  const queue = new QuestionQueue(clock());
  const control = new AbortController();
  const opened = queue.register(ask("atlas:thread"), control.signal);
  const other = queue.register({ ...ask("atlas"), sessionKey: "thread-b" });
  assert.equal(opened.ok && other.ok, true);
  if (!opened.ok || !other.ok) return;
  control.abort();
  assert.deepEqual(await opened.result, { action: "cancel", reason: "aborted" });
  assert.equal(queue.countForSession("atlas"), 1);
  assert.equal(queue.cancelFor(["thread-b"]), 1);
  assert.equal(queue.listPending().length, 0);
  assert.equal(queue.cancelSession("missing"), 0);
});

test("a human can decline, which is not an accepted answer", async () => {
  const queue = new QuestionQueue(clock());
  const opened = queue.register(ask());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const declined = queue.answer("room1", opened.record.id, "decline", human, members);
  assert.equal(declined.ok, true);
  if (!declined.ok || !("record" in declined)) return;
  assert.equal(declined.record.state, "declined");
  assert.equal(declined.record.content, undefined);
  assert.deepEqual(await opened.result, { action: "decline" });
});
