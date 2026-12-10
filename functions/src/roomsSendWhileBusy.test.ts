import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_QUEUED_HUMAN } from "./busyInput.js";
import { sendWhileBusyFor, type SendWhileBusyDb } from "./roomsSendWhileBusy.js";

function fakeDb(initial: {
  room?: Record<string, unknown> | null;
  turn?: Record<string, unknown>;
}): { db: SendWhileBusyDb; turn: () => Record<string, unknown>; room: () => Record<string, unknown> | null } {
  let turn: Record<string, unknown> = { ...(initial.turn ?? {}) };
  let room: Record<string, unknown> | null =
    initial.room === null
      ? null
      : {
          ownerUid: "owner",
          memberUids: ["alice"],
          ...(initial.room ?? {}),
          turn,
        };
  let chain: Promise<unknown> = Promise.resolve();
  const db: SendWhileBusyDb = {
    doc(path: string) {
      return { path };
    },
    async runTransaction(fn) {
      // Serialize like Firestore so concurrent appends both land.
      const run = chain.then(() =>
        fn({
          async get(ref) {
            const path = (ref as { path: string }).path;
            if (path === "rooms/room1") {
              if (!room) return { exists: false, data: () => undefined };
              return { exists: true, data: () => ({ ...room!, turn: { ...turn } }) };
            }
            return { exists: false, data: () => undefined };
          },
          update(_ref, data) {
            for (const [key, value] of Object.entries(data)) {
              if (key.startsWith("turn.")) turn[key.slice(5)] = value;
            }
            if (room) room = { ...room, turn };
          },
        }),
      );
      chain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
  return { db, turn: () => turn, room: () => room };
}

test("sendWhileBusy queues for a member and stores authorUid", async () => {
  const { db, turn } = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas", epoch: 2 } });
  const first = await sendWhileBusyFor(db, "alice", "room1", { text: "later", mode: "queue", targets: ["atlas"] }, 1_000);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.action, "queued");
  const queue = turn().queuedHuman as { id: string; text: string; authorUid: string; targets?: string[] }[];
  assert.equal(queue.length, 1);
  assert.equal(queue[0].text, "later");
  assert.equal(queue[0].authorUid, "alice");
  assert.deepEqual(queue[0].targets, ["atlas"]);
  assert.equal(queue[0].id, first.id);
});

test("sendWhileBusy double-send in the same tick keeps both items", async () => {
  const { db, turn } = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas" } });
  const a = sendWhileBusyFor(db, "alice", "room1", { text: "one", mode: "queue" }, 1);
  const b = sendWhileBusyFor(db, "alice", "room1", { text: "two", mode: "queue" }, 2);
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra.ok, true);
  assert.equal(rb.ok, true);
  const queue = turn().queuedHuman as { text: string }[];
  assert.equal(queue.length, 2);
  assert.deepEqual(queue.map((q) => q.text).sort(), ["one", "two"]);
});

test("sendWhileBusy refuses when the turn ended before the transaction write", async () => {
  let turn: Record<string, unknown> = { state: "waiting_bot", speakerId: "atlas" };
  let reads = 0;
  const db: SendWhileBusyDb = {
    doc(path: string) {
      return { path };
    },
    async runTransaction(fn) {
      return fn({
        async get() {
          reads += 1;
          // Concurrent release returned the floor before our append.
          if (reads === 1) turn = { state: "waiting_human", speakerId: null };
          return { exists: true, data: () => ({ ownerUid: "owner", turn: { ...turn } }) };
        },
        update() {
          assert.fail("must not write when the room is no longer busy");
        },
      });
    },
  };
  const result = await sendWhileBusyFor(db, "owner", "room1", { text: "late", mode: "queue" }, 1);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "failed-precondition");
});

test("sendWhileBusy: member may queue; stranger and archived room are refused", async () => {
  const ok = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas" } });
  const member = await sendWhileBusyFor(ok.db, "alice", "room1", { text: "from member", mode: "queue" }, 1);
  assert.equal(member.ok, true);

  const stranger = await sendWhileBusyFor(ok.db, "mallory", "room1", { text: "nope", mode: "queue" }, 2);
  assert.equal(stranger.ok, false);
  if (!stranger.ok) assert.equal(stranger.code, "permission-denied");

  const archived = fakeDb({
    room: { archivedAt: 9_000 },
    turn: { state: "waiting_bot", speakerId: "atlas" },
  });
  const blocked = await sendWhileBusyFor(archived.db, "alice", "room1", { text: "archived", mode: "queue" }, 3);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, "failed-precondition");
});

test("sendWhileBusy enforces the queue cap", async () => {
  const full = Array.from({ length: MAX_QUEUED_HUMAN }, (_, i) => ({
    id: `q${i}`,
    text: `t${i}`,
    authorUid: "alice",
    ts: i,
  }));
  const { db } = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas", queuedHuman: full } });
  const result = await sendWhileBusyFor(db, "alice", "room1", { text: "overflow", mode: "queue" }, 99);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "failed-precondition");
});

test("sendWhileBusy steers an MCP bot and falls back to queue for API / Maestro", async () => {
  const mcp = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas" } });
  const steered = await sendWhileBusyFor(
    mcp.db,
    "alice",
    "room1",
    { text: "nudge", mode: "steer" },
    1,
    [{ id: "atlas", mode: "mcp" }],
  );
  assert.equal(steered.ok, true);
  if (!steered.ok) return;
  assert.equal(steered.action, "steer");
  const steers = mcp.turn().steers as { text: string; authorUid: string }[];
  assert.equal(steers.length, 1);
  assert.equal(steers[0].authorUid, "alice");

  const api = fakeDb({ turn: { state: "waiting_bot", speakerId: "nova" } });
  const fallback = await sendWhileBusyFor(
    api.db,
    "owner",
    "room1",
    { text: "wait", mode: "steer" },
    2,
    [{ id: "nova", mode: "api" }],
  );
  assert.equal(fallback.ok, true);
  if (!fallback.ok) return;
  assert.equal(fallback.action, "queued");
  assert.equal(fallback.fallback, true);
  assert.equal((api.turn().queuedHuman as unknown[]).length, 1);
  assert.equal(api.turn().steers, undefined);

  const maestro = fakeDb({ turn: { state: "waiting_bot", speakerId: "orchestrator" } });
  const queued = await sendWhileBusyFor(maestro.db, "owner", "room1", { text: "after think", mode: "steer" }, 3);
  assert.equal(queued.ok, true);
  if (!queued.ok) return;
  assert.equal(queued.action, "queued");
});

test("sendWhileBusy keeps threadId on a queued reply", async () => {
  const { db, turn } = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas" } });
  const result = await sendWhileBusyFor(
    db,
    "alice",
    "room1",
    { text: "thread reply later", mode: "queue", threadId: "root1" },
    5,
  );
  assert.equal(result.ok, true);
  const queue = turn().queuedHuman as { threadId?: string }[];
  assert.equal(queue[0].threadId, "root1");
});

test("sendWhileBusy refuses interrupt mode (client must send a normal text message)", async () => {
  const { db } = fakeDb({ turn: { state: "waiting_bot", speakerId: "atlas" } });
  const result = await sendWhileBusyFor(db, "alice", "room1", { text: "replace", mode: "interrupt" }, 1);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "invalid-argument");
});
