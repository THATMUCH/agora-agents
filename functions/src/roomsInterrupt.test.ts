import assert from "node:assert/strict";
import { test } from "node:test";
import {
  interruptRoomFor,
  interruptSystemText,
  interruptTurnPatch,
  mayInterrupt,
} from "./roomsInterrupt.js";

test("mayInterrupt is false when the human already has the floor", () => {
  assert.equal(mayInterrupt({ state: "idle" }), false);
  assert.equal(mayInterrupt({ state: "waiting_human" }), false);
  assert.equal(mayInterrupt({ state: "waiting_bot" }), true);
  assert.equal(mayInterrupt({ state: "summarizing" }), true);
});

test("interruptTurnPatch bumps epoch and clears the speaker", () => {
  assert.deepEqual(interruptTurnPatch({ state: "waiting_bot", speakerId: "atlas", epoch: 3 }), {
    state: "waiting_human",
    speakerId: null,
    instruction: null,
    epoch: 4,
  });
  assert.equal(interruptSystemText("Maestro", "Admin"), "Maestro · tour interrompu, la main est à Admin.");
});

test("interruptRoomFor posts a system message and refuses strangers", async () => {
  const messages: Record<string, unknown>[] = [];
  let turn: Record<string, unknown> = { state: "waiting_bot", speakerId: "atlas", epoch: 2, instruction: "go" };
  const db = {
    doc(path: string) {
      assert.equal(path, "rooms/room1");
      return {
        async get() {
          return {
            exists: true,
            data: () => ({ ownerUid: "owner", memberUids: ["alice"], turn }),
          };
        },
        async update(data: Record<string, unknown>) {
          for (const [key, value] of Object.entries(data)) {
            if (key.startsWith("turn.")) turn[key.slice(5)] = value;
          }
        },
        collection(name: string) {
          assert.equal(name, "messages");
          return {
            async add(data: Record<string, unknown>) {
              messages.push(data);
              return { id: "sys1" };
            },
          };
        },
      };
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
  assert.equal(messages.length, 1);
  assert.equal(messages[0].authorId, "orchestrator");
  assert.equal(messages[0].kind, "system");
  assert.match(String(messages[0].text), /tour interrompu/);

  const again = await interruptRoomFor(db, "owner", "room1", 9_001);
  assert.deepEqual(again, { ok: true, skipped: true });
  assert.equal(messages.length, 1);
});
