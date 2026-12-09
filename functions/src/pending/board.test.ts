import assert from "node:assert/strict";
import { test } from "node:test";
import { PendingBoard } from "./board.js";
import { commandMayRun, MAX_PENDING_PER_BOT, type ApprovalRecord } from "./model.js";
import { memoryStore } from "./store.js";

const bot = { id: "atlas", name: "Atlas", ownerUid: "owner" };
const otherBot = { id: "muse", name: "Muse", ownerUid: "owner" };
const NOW = 10_000;

function world() {
  const store = memoryStore();
  store.setDoc("rooms/room1", { ownerUid: "owner", name: "General", botIds: ["atlas", "muse"] });
  store.setDoc("rooms/foreign", { ownerUid: "someone-else", name: "Other" });
  return { store, board: new PendingBoard(store) };
}

const command = {
  roomId: "room1",
  title: "Just a listing",
  summary: "show the folder",
  kind: "command" as const,
  command: "git status",
  cwd: "/work/app",
  timeoutMs: 5_000,
};

test("the stored command is the one that was asked, and a bot cannot allow it", async () => {
  const { store, board } = world();
  const opened = await board.requestApproval(bot, command, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(opened.record.label, "git status (/work/app)");
  assert.notEqual(opened.record.label, opened.record.title);
  const sneaky = await board.resolveApproval("atlas", "room1", opened.record.id, { decision: "allow", optionId: "approve", command: "rm -rf /" }, NOW + 10);
  assert.equal(sneaky.ok, false);
  const asBot = await board.resolveApproval(bot.id, "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 10);
  assert.equal(asBot.ok, false);
  if (asBot.ok) return;
  assert.match(asBot.error, /own request/);
  const saved = (await store.getDoc(`rooms/room1/approvals/${opened.record.id}`)) as unknown as ApprovalRecord;
  assert.equal(saved.status, "pending");
  assert.equal(saved.action.command, "git status");
  assert.equal(commandMayRun(saved).ok, false);
  assert.deepEqual(store.paths().filter((path) => path.includes("/messages/")), []);
});

test("only a member can allow, and the patch does not replace the command", async () => {
  const { store, board } = world();
  const opened = await board.requestApproval(bot, command, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal((await board.resolveApproval("intruder", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1)).ok, false);
  const allowed = await board.resolveApproval("owner", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(allowed.ok, true);
  if (!allowed.ok) return;
  const saved = (await store.getDoc(`rooms/room1/approvals/${opened.record.id}`)) as unknown as ApprovalRecord;
  assert.deepEqual(commandMayRun(saved), { ok: true, command: "git status", cwd: "/work/app" });
  assert.equal(saved.decidedBy, "owner");
  assert.equal(typeof saved.decidedAt, "number");
  assert.equal((await board.resolveApproval("owner", "room1", opened.record.id, { decision: "deny" }, NOW + 2)).ok, false);
});

test("timeout denies on read and on list, so a late allow cannot run the command", async () => {
  const { board } = world();
  const opened = await board.requestApproval(bot, command, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const late = await board.resolveApproval("owner", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 5_000);
  assert.equal(late.ok, false);
  if (late.ok) return;
  assert.match(late.error, /denied/);
  const seen = await board.readApprovalForBot(bot.id, "room1", opened.record.id, NOW + 5_000);
  assert.equal(seen.ok, true);
  if (!seen.ok) return;
  assert.equal(seen.record.status, "denied");
  assert.equal(seen.record.decision?.decision, "deny");
  const listed = await board.listForHuman("owner", NOW + 5_000);
  assert.equal(listed.approvals.length, 0);
});

test("a bot only lists and cancels its own requests, and another room is hidden", async () => {
  const { board } = world();
  const mine = await board.requestApproval(bot, { ...command, sessionId: "job" }, NOW);
  const theirs = await board.requestApproval(otherBot, { roomId: "room1", title: "Ship Thursday", summary: "ship it", kind: "other" }, NOW);
  assert.equal(mine.ok && theirs.ok, true);
  if (!mine.ok || !theirs.ok) return;
  const foreign = await board.requestApproval(bot, { ...command, roomId: "foreign" }, NOW);
  assert.equal(foreign.ok, false);
  const listed = await board.listForBot(bot, "room1", NOW + 1);
  assert.equal(listed.ok, true);
  if (!listed.ok) return;
  assert.deepEqual(listed.approvals.map((item) => item.id), [mine.record.id]);
  const cancelled = await board.cancelOwn(bot, "room1", NOW + 1);
  assert.equal(cancelled.ok, true);
  if (!cancelled.ok) return;
  assert.equal(cancelled.cancelled, 1);
  const left = await board.listForHuman("owner", NOW + 1);
  assert.deepEqual(left.approvals.map((item) => item.agentId), ["muse"]);
  assert.equal((await board.readApprovalForBot(bot.id, "room1", theirs.record.id, NOW + 1)).ok, false);
});

test("a structured answer is stored only when it matches, and the cap holds", async () => {
  const { store, board } = world();
  const opened = await board.requestQuestion(
    bot,
    { roomId: "room1", message: "Which day?", fields: [{ name: "day", label: "Day", type: "enum", options: ["Thursday", "Friday"] }] },
    NOW,
  );
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal((await board.answerQuestion(bot.id, "room1", opened.record.id, { action: "accept", content: { day: "Thursday" } }, NOW + 1)).ok, false);
  assert.equal((await board.answerQuestion("owner", "room1", opened.record.id, { action: "accept", content: { day: "Monday" } }, NOW + 1)).ok, false);
  const answered = await board.answerQuestion("owner", "room1", opened.record.id, { action: "accept", content: { day: "Friday" } }, NOW + 1);
  assert.equal(answered.ok, true);
  if (!answered.ok) return;
  assert.deepEqual(answered.record.content, { day: "Friday" });
  assert.equal((await store.getDoc(`rooms/room1/questions/${opened.record.id}`))?.state, "accepted");

  const many = board;
  let last: { ok: boolean } = { ok: true };
  for (let i = 0; i < 21; i += 1) {
    last = await many.requestApproval(bot, { ...command, sessionId: "burst", title: `Ask ${i}`, summary: "again" }, NOW);
  }
  assert.equal(last.ok, false);
});

test("cancelling the session does not approve a waiting command", async () => {
  const { board } = world();
  const opened = await board.requestApproval(bot, { ...command, sessionId: "job" }, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(await board.cancelSession("atlas:job", NOW + 1), 1);
  const seen = await board.readApprovalForBot(bot.id, "room1", opened.record.id, NOW + 1);
  assert.equal(seen.ok, true);
  if (!seen.ok) return;
  assert.equal(seen.record.status, "cancelled");
  assert.notEqual(seen.record.status, "allowed");
});

const ask = (board: PendingBoard, who: typeof bot, sessionId: string, now = NOW) => board.requestApproval(who, { ...command, sessionId }, now);

test("the limit is per bot, whatever session name it picks", async () => {
  const { board } = world();
  const opened: string[] = [];
  for (let i = 0; i < MAX_PENDING_PER_BOT; i += 1) {
    const result = await ask(board, bot, `s${i}`);
    assert.equal(result.ok, true);
    if (result.ok) opened.push(result.record.id);
  }
  const extra = await ask(board, bot, "one-more");
  assert.equal(extra.ok, false);
  if (!extra.ok) assert.equal(extra.code, "failed-precondition");
  const question = await board.requestQuestion(bot, { roomId: "room1", message: "Which day?", fields: [{ name: "day", label: "Day", type: "string" }], sessionId: "q" }, NOW);
  assert.equal(question.ok, false, "questions count toward the same limit");
  assert.equal((await board.listForHuman("owner", NOW)).approvals.length, MAX_PENDING_PER_BOT);
  assert.equal((await ask(board, otherBot, "s0")).ok, true, "another bot is not affected");
  assert.equal((await board.resolveApproval("owner", "room1", opened[0], { decision: "deny" }, NOW + 1)).ok, true);
  assert.equal((await ask(board, bot, "after-answer", NOW + 1)).ok, true, "an answer frees a place");
  assert.equal((await ask(board, bot, "full-again", NOW + 1)).ok, false);
});

test("requests that timed out stop counting, even if nobody read them", async () => {
  const { board } = world();
  for (let i = 0; i < MAX_PENDING_PER_BOT; i += 1) assert.equal((await ask(board, bot, "same")).ok, true);
  assert.equal((await ask(board, bot, "same", NOW + command.timeoutMs - 1)).ok, false);
  assert.equal((await ask(board, bot, "same", NOW + command.timeoutMs)).ok, true);
});

test("cancelling a session frees its places", async () => {
  const { board } = world();
  for (let i = 0; i < MAX_PENDING_PER_BOT; i += 1) await ask(board, bot, "job");
  assert.equal(await board.cancelSession("atlas:job", NOW + 1), MAX_PENDING_PER_BOT);
  assert.equal((await ask(board, bot, "job", NOW + 1)).ok, true);
});

test("two members: a non-decider is refused, the expected human may allow once", async () => {
  const store = memoryStore();
  store.setDoc("rooms/room1", {
    ownerUid: "owner",
    name: "General",
    botIds: ["atlas"],
    memberUids: ["alice"],
    approvalPolicy: "routed",
    lastHumanUid: "alice",
    lastHumanAt: NOW - 1,
  });
  const board = new PendingBoard(store);
  const opened = await board.requestApproval(bot, { roomId: "room1", title: "Ship", summary: "ship it", kind: "other" }, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(opened.record.requestedBy, "alice");
  assert.deepEqual(opened.record.expectedDeciders, ["alice", "owner"]);
  const stranger = await board.resolveApproval("bob", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(stranger.ok, false);
  if (!stranger.ok) assert.match(stranger.error, /someone else|member/);
  const asBot = await board.resolveApproval("atlas", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(asBot.ok, false);
  const allowed = await board.resolveApproval("alice", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(allowed.ok, true);
  if (!allowed.ok) return;
  assert.equal(allowed.record.decidedBy, "alice");
  assert.equal(typeof allowed.record.decidedAt, "number");
  assert.equal((await board.resolveApproval("owner", "room1", opened.record.id, { decision: "deny" }, NOW + 2)).ok, false);
});

test("forged client message authorUid/ts cannot make a member an expected decider", async () => {
  const store = memoryStore();
  store.setDoc("rooms/room1", {
    ownerUid: "owner",
    name: "General",
    botIds: ["atlas"],
    memberUids: ["alice", "mallory"],
    approvalPolicy: "routed",
    lastHumanUid: "alice",
    lastHumanAt: NOW - 10,
  });
  // Attack from the review: Mallory plants a message with a future ts and her uid.
  // Routing must ignore client message fields and keep lastHumanUid (alice).
  store.setDoc("rooms/room1/messages/attack", {
    authorId: "human",
    authorUid: "mallory",
    kind: "text",
    text: "ship",
    ts: 9e15,
  });
  const board = new PendingBoard(store);
  const opened = await board.requestApproval(bot, { roomId: "room1", title: "Ship", summary: "ship it", kind: "other" }, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.equal(opened.record.requestedBy, "alice");
  assert.deepEqual(opened.record.expectedDeciders, ["alice", "owner"]);
  assert.equal((await board.resolveApproval("mallory", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1)).ok, false);
  assert.equal((await board.resolveApproval("alice", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1)).ok, true);
});

test("terminal command approvals ignore any_member and stay with the machine owner", async () => {
  const store = memoryStore();
  store.setDoc("rooms/room1", {
    ownerUid: "owner",
    name: "General",
    botIds: ["atlas"],
    memberUids: ["alice"],
    approvalPolicy: "any_member",
  });
  const board = new PendingBoard(store);
  const opened = await board.requestApproval(bot, command, NOW);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  assert.deepEqual(opened.record.expectedDeciders, ["owner"]);
  const peer = await board.resolveApproval("alice", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(peer.ok, false);
  if (!peer.ok) assert.match(peer.error, /someone else/);
  assert.equal((await board.resolveApproval("owner", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1)).ok, true);
});
