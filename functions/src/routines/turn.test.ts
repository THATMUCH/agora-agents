import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_TURN, type Turn } from "../engine.js";
import { planRoutineTurn } from "./turn.js";

const now = 10_000_000;
const bot = { id: "atlas", name: "Atlas", online: true, resting: false };
const base = {
  bot,
  now,
  firedAt: now - 1_000,
  ttlMs: 15 * 60 * 1000,
  text: "Résume les décisions d'hier.",
  dedupeKey: "schedule:standup:1",
  name: "standup",
};

test("a finished session can start one fresh routine turn", () => {
  const turn: Turn = { ...IDLE_TURN, state: "waiting_human", turnsSinceHuman: 5, epoch: 3 };
  const plan = planRoutineTurn({ ...base, turn });
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.patch.turnsSinceHuman, 0);
  assert.equal(plan.patch.epoch, 4);
  assert.equal(plan.patch.routineHold, true);
});

test("grants one turn when the room is idle", () => {
  const plan = planRoutineTurn({ ...base, turn: { ...IDLE_TURN } });
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.patch.speakerId, "atlas");
  assert.equal(plan.patch.state, "waiting_bot");
  assert.equal(plan.patch.routineHold, true);
  assert.equal(plan.patch.turnsSinceHuman, 0);
  assert.equal(plan.patch.instruction, base.text);
  assert.equal(plan.patch.handled, base.dedupeKey);
  assert.equal(plan.patch.epoch, 1);
});

test("does not take the floor from a bot who already has it", () => {
  const turn: Turn = { ...IDLE_TURN, state: "waiting_bot", speakerId: "ceo", epoch: 4, turnsSinceHuman: 2 };
  const plan = planRoutineTurn({ ...base, turn });
  assert.deepEqual(plan, { ok: false, reason: "busy" });
});

test("does not interrupt the orchestrator while it is thinking or summarizing", () => {
  for (const state of ["waiting_bot", "summarizing"] as const) {
    const turn: Turn = { ...IDLE_TURN, state, speakerId: state === "summarizing" ? "orchestrator" : "orchestrator", epoch: 2 };
    assert.equal(planRoutineTurn({ ...base, turn }).ok, false);
  }
});

test("a stale firing is dropped and a human turn is not required to keep ordinary messages", () => {
  const stale = planRoutineTurn({ ...base, firedAt: now - 60 * 60 * 1000, ttlMs: 15 * 60 * 1000, turn: { ...IDLE_TURN, state: "waiting_human", turnsSinceHuman: 5 } });
  assert.deepEqual(stale, { ok: false, reason: "expired" });
});

test("the same dedupe key does not grant a second time", () => {
  const turn: Turn = { ...IDLE_TURN, handled: base.dedupeKey };
  assert.equal(planRoutineTurn({ ...base, turn }).ok, false);
  if (planRoutineTurn({ ...base, turn }).ok) return;
  assert.equal((planRoutineTurn({ ...base, turn }) as { reason: string }).reason, "duplicate");
});

test("an offline, resting, or unknown bot does not get the floor", () => {
  const idle = { ...IDLE_TURN, state: "waiting_human" as const };
  assert.equal((planRoutineTurn({ ...base, bot: { ...bot, online: false }, turn: idle }) as { reason: string }).reason, "offline");
  assert.equal((planRoutineTurn({ ...base, bot: { ...bot, resting: true }, turn: idle }) as { reason: string }).reason, "resting");
  assert.equal((planRoutineTurn({ ...base, bot: undefined, turn: idle }) as { reason: string }).reason, "unknown_bot");
});

test("a prompt that looks like a secret is refused and is not copied into the note", () => {
  const secret = "sk-" + "a".repeat(24);
  const plan = planRoutineTurn({ ...base, text: `clé ${secret}`, turn: { ...IDLE_TURN } });
  assert.equal(plan.ok, false);
  assert.equal(JSON.stringify(plan).includes(secret), false);
});
