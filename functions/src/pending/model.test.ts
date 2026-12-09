import assert from "node:assert/strict";
import { test } from "node:test";
import {
  authorizeResolver,
  buildApprovalRecord,
  computeExpectedDeciders,
  effectiveDeciders,
  settleApproval,
} from "./model.js";

const members = ["owner", "alice", "bob"];

test("routed policy names requester, bot owner, and room owner", () => {
  assert.deepEqual(
    computeExpectedDeciders({
      members,
      roomOwnerUid: "owner",
      botOwnerUid: "owner",
      requestedBy: "alice",
      policy: "routed",
      kind: "other",
    }),
    ["alice", "owner"],
  );
});

test("any_member policy keeps every member, and a single-person room stays that one person", () => {
  assert.deepEqual(
    computeExpectedDeciders({
      members,
      roomOwnerUid: "owner",
      botOwnerUid: "owner",
      requestedBy: "alice",
      policy: "any_member",
      kind: "merge",
    }),
    members,
  );
  assert.deepEqual(
    computeExpectedDeciders({
      members: ["owner"],
      roomOwnerUid: "owner",
      botOwnerUid: "owner",
      requestedBy: "owner",
      policy: "routed",
      kind: "other",
    }),
    ["owner"],
  );
});

test("command approvals are limited to the machine owner even when policy is any_member", () => {
  assert.deepEqual(
    computeExpectedDeciders({
      members,
      roomOwnerUid: "owner",
      botOwnerUid: "alice",
      requestedBy: "bob",
      policy: "any_member",
      kind: "command",
      machineOwnerUid: "alice",
    }),
    ["alice"],
  );
});

test("authorizeResolver refuses bots, strangers, and non-deciders with plain language", () => {
  const record = buildApprovalRecord(
    {
      roomId: "room1",
      sessionId: "atlas",
      agentId: "atlas",
      agentName: "Atlas",
      title: "Ship",
      action: { kind: "other", summary: "ship" },
      requestedBy: "alice",
      expectedDeciders: ["alice", "owner"],
    },
    1_000,
  );
  const asBot = authorizeResolver({ kind: "bot", botId: "atlas" }, members, "atlas", record.expectedDeciders);
  assert.equal(asBot.ok, false);
  if (!asBot.ok) assert.match(asBot.error, /own request/);
  const stranger = authorizeResolver({ kind: "human", uid: "intruder" }, members, "atlas", record.expectedDeciders);
  assert.equal(stranger.ok, false);
  if (!stranger.ok) assert.match(stranger.error, /member/);
  const wrong = authorizeResolver({ kind: "human", uid: "bob" }, members, "atlas", record.expectedDeciders);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error, /someone else/);
  assert.equal(authorizeResolver({ kind: "human", uid: "alice" }, members, "atlas", record.expectedDeciders).ok, true);
});

test("settleApproval is single-use and records decidedBy", () => {
  const record = buildApprovalRecord(
    {
      roomId: "room1",
      sessionId: "atlas",
      agentId: "atlas",
      agentName: "Atlas",
      title: "Ship",
      action: { kind: "other", summary: "ship" },
      requestedBy: "owner",
      expectedDeciders: ["owner"],
    },
    1_000,
  );
  const first = settleApproval(record, { type: "resolve", decision: { decision: "allow", optionId: "approve" }, actor: { kind: "human", uid: "owner" }, members: ["owner"] }, 1_010);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.record.decidedBy, "owner");
  assert.equal(first.record.decidedAt, 1_010);
  const second = settleApproval(first.record, { type: "resolve", decision: { decision: "deny" }, actor: { kind: "human", uid: "owner" }, members: ["owner"] }, 1_020);
  assert.equal(second.ok, false);
  assert.equal(second.changed, false);
});

test("effectiveDeciders falls back to the room owner only, never every member", () => {
  assert.deepEqual(effectiveDeciders(undefined, members, "owner"), ["owner"]);
  assert.deepEqual(effectiveDeciders([], members, "owner"), ["owner"]);
  assert.deepEqual(effectiveDeciders(["alice", "gone"], members, "owner"), ["alice"]);
  assert.deepEqual(effectiveDeciders(["gone"], members, "owner"), ["owner"]);
  assert.deepEqual(effectiveDeciders(["gone"], members, ""), ["owner"]);
});
