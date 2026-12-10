import assert from "node:assert/strict";
import { test } from "node:test";
import { ApprovalQueue, type Clock } from "./approvalQueue.js";
import { APPROVE_OPTION_ID, commandMayRun, type ApprovalRecord } from "./model.js";

const human = { kind: "human" as const, uid: "owner" };
const members = ["owner"];

function clock(start = 1_000): Clock & { advance(ms: number): void } {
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
      const due = [...timers.values()].filter((timer) => !timer.cleared && timer.at <= now).sort((a, b) => a.at - b.at);
      for (const timer of due) {
        if (timer.cleared) continue;
        timer.cleared = true;
        timer.fn();
      }
    },
  };
}

const command = (extra: { command?: string; timeoutMs?: number; sessionId?: string; requestedBy?: string; expectedDeciders?: string[] } = {}) => ({
  roomId: "room1",
  sessionId: extra.sessionId ?? "atlas",
  agentId: "atlas",
  agentName: "Atlas",
  title: "List the files",
  action: { kind: "command" as const, summary: "list", command: extra.command ?? "ls -la", cwd: "/work/app" },
  requestedBy: extra.requestedBy ?? "owner",
  expectedDeciders: extra.expectedDeciders ?? ["owner"],
  ...(extra.timeoutMs ? { timeoutMs: extra.timeoutMs } : {}),
});

test("a human member can allow a request, and the gate returns the stored command", async () => {
  const queue = new ApprovalQueue(clock());
  const asked = "ls -la";
  const opened = queue.register(command({ command: asked }));
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const input = { command: asked };
  input.command = "rm -rf /";
  const decision = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, human, members);
  assert.equal(decision.ok, true);
  if (!decision.ok || !("record" in decision)) return;
  const run = commandMayRun(decision.record);
  assert.deepEqual(run, { ok: true, command: "ls -la", cwd: "/work/app" });
  assert.deepEqual(await opened.result, { decision: "allow", optionId: APPROVE_OPTION_ID });
  assert.equal(queue.listPending().length, 0);
});

test("a bot cannot approve its own request, and a non-member cannot either", () => {
  const queue = new ApprovalQueue(clock());
  const opened = queue.register(command());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const bot = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, { kind: "bot", botId: "atlas" }, members);
  assert.equal(bot.ok, false);
  if (bot.ok) return;
  assert.match(bot.error, /own request/);
  const stranger = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, { kind: "human", uid: "other" }, members);
  assert.equal(stranger.ok, false);
  const sameId = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, { kind: "human", uid: "atlas" }, ["atlas"]);
  assert.equal(sameId.ok, false);
  if (sameId.ok) return;
  assert.match(sameId.error, /own request/);
  assert.equal(queue.get(opened.record.id)?.status, "pending");
  assert.equal(commandMayRun(queue.get(opened.record.id) as ApprovalRecord).ok, false);
});

test("timeout denies and a later allow does not run the command", async () => {
  const time = clock();
  const events: string[] = [];
  const queue = new ApprovalQueue(time);
  queue.on((event) => events.push(event.type));
  const opened = queue.register(command({ timeoutMs: 1000 }));
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  time.advance(1000);
  assert.deepEqual(await opened.result, { decision: "deny", reason: "timeout" });
  assert.deepEqual(events, ["registered", "timeout"]);
  const late = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, human, members);
  assert.equal(late.ok, false);
  const stored = queue.get(opened.record.id);
  assert.equal(stored?.status, "denied");
  assert.equal(stored && commandMayRun(stored).ok, false);
});

test("an allow choice that is not the approve option does not allow", () => {
  const queue = new ApprovalQueue(clock());
  const opened = queue.register(command());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const rejected = queue.resolve("room1", opened.record.id, { decision: "allow", optionId: "reject" }, human, members);
  assert.equal(rejected.ok, false);
  assert.equal(queue.get(opened.record.id)?.status, "pending");
  const denied = queue.resolve("room1", opened.record.id, { decision: "deny" }, human, members);
  assert.equal(denied.ok, true);
  if (!denied.ok || !("record" in denied)) return;
  assert.equal(commandMayRun(denied.record).ok, false);
  assert.equal(queue.resolve("room1", opened.record.id, { decision: "allow", optionId: APPROVE_OPTION_ID }, human, members).ok, false);
});

test("cancelling a session withdraws its pending approvals and nothing is allowed", async () => {
  const queue = new ApprovalQueue(clock());
  const first = queue.register(command({ sessionId: "atlas:job" }));
  const other = queue.register(command({ sessionId: "atlas" }));
  assert.equal(first.ok && other.ok, true);
  if (!first.ok || !other.ok) return;
  assert.equal(queue.cancelSession("atlas:job"), 1);
  assert.deepEqual(await first.result, { decision: "cancel", reason: "session_ended" });
  assert.deepEqual(queue.listPending({ sessionId: "atlas" }).map((item) => item.id), [other.record.id]);
  assert.equal(commandMayRun(queue.get(first.record.id) as ApprovalRecord).ok, false);
  assert.equal(queue.resolve("room1", "missing", { decision: "allow", optionId: APPROVE_OPTION_ID }, human, members).ok, false);
});

test("a misleading title does not hide the command, and timeout cannot be disabled", () => {
  const queue = new ApprovalQueue(clock());
  const opened = queue.register(command());
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(opened.record.title, "List the files");
  assert.equal(opened.record.action.command, "ls -la");
  assert.equal(queue.register({ ...command(), timeoutMs: 0 }).ok, false);
  assert.equal(queue.listPending({ roomId: "room1" }).length, 1);
  assert.equal(queue.listPending({ roomId: "other" }).length, 0);
});
