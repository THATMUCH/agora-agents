import assert from "node:assert/strict";
import { test } from "node:test";
import {
  interruptRoomFor,
  interruptSystemText,
  interruptTurnPatch,
  mayInterrupt,
  type InterruptDb,
} from "./roomsInterrupt.js";

test("mayInterrupt is false when the human already has the floor", () => {
  assert.equal(mayInterrupt({ state: "idle" }), false);
  assert.equal(mayInterrupt({ state: "waiting_human" }), false);
  assert.equal(mayInterrupt({ state: "waiting_bot" }), true);
  assert.equal(mayInterrupt({ state: "summarizing" }), true);
});

test("interruptTurnPatch bumps epoch, clears the speaker, and drops queue/steers", () => {
  assert.deepEqual(interruptTurnPatch({ state: "waiting_bot", speakerId: "atlas", epoch: 3, queuedHuman: [{ id: "q" }], steers: [{ id: "s" }] }), {
    state: "waiting_human",
    speakerId: null,
    instruction: null,
    epoch: 4,
    queuedHuman: [],
    steers: [],
  });
  assert.equal(interruptSystemText("Maestro", "Admin"), "Maestro · tour interrompu, la main est à Admin.");
});

test("interruptRoomFor posts a system message and refuses strangers", async () => {
  const messages = new Map<string, Record<string, unknown>>();
  let turn: Record<string, unknown> = { state: "waiting_bot", speakerId: "atlas", epoch: 2, instruction: "go" };
  let room = { ownerUid: "owner", memberUids: ["alice"], turn } as Record<string, unknown>;

  const db: InterruptDb = {
    doc(path: string) {
      return { path };
    },
    async runTransaction(fn) {
      return fn({
        async get(ref) {
          const path = (ref as { path: string }).path;
          if (path === "rooms/room1") {
            return { exists: true, data: () => ({ ...room, turn: { ...turn } }) };
          }
          return { exists: false, data: () => undefined };
        },
        update(ref, data) {
          assert.equal((ref as { path: string }).path, "rooms/room1");
          for (const [key, value] of Object.entries(data)) {
            if (key.startsWith("turn.")) turn[key.slice(5)] = value;
          }
          room = { ...room, turn };
        },
        set(ref, data) {
          const path = (ref as { path: string }).path;
          assert.match(path, /^rooms\/room1\/messages\//);
          messages.set(path, data);
        },
      });
    },
  };

  const stranger = await interruptRoomFor(db, "mallory", "room1", 9_000);
  assert.equal(stranger.ok, false);
  if (!stranger.ok) assert.equal(stranger.code, "permission-denied");

  const done = await interruptRoomFor(db, "alice", "room1", 9_000);
  assert.equal(done.ok, true);
  if (!done.ok || done.skipped) return;
  assert.equal(done.epoch, 3);
  assert.equal(turn.state, "waiting_human");
  assert.equal(turn.speakerId, null);
  assert.equal(turn.epoch, 3);
  assert.equal(messages.size, 1);
  const stored = [...messages.values()][0];
  assert.equal(stored.authorId, "orchestrator");
  assert.equal(stored.kind, "system");
  assert.match(String(stored.text), /tour interrompu/);

  const again = await interruptRoomFor(db, "owner", "room1", 9_001);
  assert.deepEqual(again, { ok: true, skipped: true });
  assert.equal(messages.size, 1);
});

test("interruptRoomFor re-reads the turn inside the transaction", async () => {
  let turn: Record<string, unknown> = { state: "waiting_bot", speakerId: "atlas", epoch: 7 };
  let reads = 0;
  const db: InterruptDb = {
    doc(path: string) {
      return { path };
    },
    async runTransaction(fn) {
      return fn({
        async get(ref) {
          reads += 1;
          assert.equal((ref as { path: string }).path, "rooms/room1");
          // Concurrent orchestrator moved the floor before our write.
          if (reads === 1) turn = { state: "waiting_human", speakerId: null, epoch: 8 };
          return {
            exists: true,
            data: () => ({ ownerUid: "owner", turn: { ...turn } }),
          };
        },
        update() {
          assert.fail("must not write when the floor is already with the human");
        },
        set() {
          assert.fail("must not write when the floor is already with the human");
        },
      });
    },
  };
  const result = await interruptRoomFor(db, "owner", "room1", 1);
  assert.deepEqual(result, { ok: true, skipped: true });
  assert.equal(reads, 1);
});

test("interruptRoomFor clears queuedHuman and steers in the same transaction", async () => {
  let turn: Record<string, unknown> = {
    state: "waiting_bot",
    speakerId: "atlas",
    epoch: 1,
    queuedHuman: [{ id: "q1", text: "later", authorUid: "alice", ts: 1 }],
    steers: [{ id: "s1", text: "note", authorUid: "alice", ts: 1 }],
  };
  const db: InterruptDb = {
    doc(path: string) {
      return { path };
    },
    async runTransaction(fn) {
      return fn({
        async get() {
          return { exists: true, data: () => ({ ownerUid: "owner", memberUids: ["alice"], turn: { ...turn } }) };
        },
        update(_ref, data) {
          for (const [key, value] of Object.entries(data)) {
            if (key.startsWith("turn.")) turn[key.slice(5)] = value;
          }
        },
        set() {},
      });
    },
  };
  const done = await interruptRoomFor(db, "alice", "room1", 9_000);
  assert.equal(done.ok, true);
  assert.deepEqual(turn.queuedHuman, []);
  assert.deepEqual(turn.steers, []);
  assert.equal(turn.epoch, 2);
});
