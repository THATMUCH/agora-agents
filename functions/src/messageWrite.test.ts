import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanMemberUids,
  humanMessageCreate,
  requesterAfterHumanMessage,
  requesterFromRoom,
} from "./messageWrite.js";

const NOW = 1_000_000;
const base = { authorId: "human", authorUid: "alice", kind: "text", text: "hi", ts: NOW };

test("humanMessageCreate accepts a valid human text message from the signed-in uid", () => {
  const ok = humanMessageCreate(base, "alice", NOW);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.deepEqual(ok.data, base);
});

test("humanMessageCreate refuses forged authorUid, bot authorId, and skewed ts", () => {
  assert.equal(humanMessageCreate({ ...base, authorUid: "owner" }, "mallory", NOW).ok, false);
  assert.equal(humanMessageCreate({ ...base, authorId: "atlas" }, "mallory", NOW).ok, false);
  assert.equal(humanMessageCreate({ ...base, kind: "proposal" }, "alice", NOW).ok, false);
  assert.equal(humanMessageCreate({ ...base, ts: 9e15 }, "mallory", NOW).ok, false);
  assert.equal(humanMessageCreate({ ...base, ts: NOW - 120_000 }, "alice", NOW).ok, false);
  assert.equal(humanMessageCreate({ ...base, status: "pending" }, "alice", NOW).ok, false);
});

test("requesterFromRoom uses lastHumanUid only when still a member; never client message fields", () => {
  const members = ["owner", "alice", "mallory"];
  assert.equal(requesterFromRoom({ lastHumanUid: "alice", ownerUid: "owner" }, members, "owner"), "alice");
  assert.equal(requesterFromRoom({ lastHumanUid: "gone", ownerUid: "owner" }, members, "owner"), "owner");
  assert.equal(requesterFromRoom({ ownerUid: "owner" }, members, "owner"), "owner");
  // Forged message authorUid on a doc is irrelevant: this helper never reads messages.
  assert.equal(requesterFromRoom({ lastHumanUid: "mallory", ownerUid: "owner" }, ["owner", "alice"], "owner"), "owner");
});

test("requesterAfterHumanMessage skips bridge inbound; uses member authorUid otherwise", () => {
  const members = ["owner", "alice"];
  assert.equal(
    requesterAfterHumanMessage({ bridgeSource: { provider: "telegram" }, authorUid: "alice" }, members, "owner"),
    null,
  );
  assert.equal(requesterAfterHumanMessage({ authorUid: "alice" }, members, "owner"), "alice");
  assert.equal(requesterAfterHumanMessage({ authorUid: "gone" }, members, "owner"), "owner");
  assert.equal(requesterAfterHumanMessage({}, members, "owner"), "owner");
});

test("cleanMemberUids rejects non-strings, duplicates, owner, and oversize lists", () => {
  assert.deepEqual(cleanMemberUids(["alice", "bob"], "owner"), ["alice", "bob"]);
  assert.equal(cleanMemberUids(["alice", "alice"], "owner"), null);
  assert.equal(cleanMemberUids(["owner"], "owner"), null);
  assert.equal(cleanMemberUids([1], "owner"), null);
  assert.equal(cleanMemberUids(Array.from({ length: 33 }, (_, i) => `u${i}`), "owner"), null);
  assert.deepEqual(cleanMemberUids(undefined, "owner"), []);
});
