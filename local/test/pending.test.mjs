// Pending approvals round-trip through the local SQLite document store.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { DocDb, Forbidden, readForUi, writeForUi } = createRequire(import.meta.url)("../dist/app/server.cjs");
const { PendingBoard } = await import("../../functions/lib/pending/board.js");
const { docStore } = await import("../../functions/lib/pending/store.js");
const { commandMayRun } = await import("../../functions/lib/pending/model.js");

const NOW = 50_000;
const bot = { id: "atlas", name: "Atlas", ownerUid: "local" };

test("approvals live in SQLite, time out as deny, and the page cannot grant them", async () => {
  const db = new DocDb(":memory:");
  const board = new PendingBoard(docStore(db));
  await db.doc("rooms/room1").set({ ownerUid: "local", name: "General", botIds: ["atlas"] });

  const opened = await board.requestApproval(
    bot,
    { roomId: "room1", title: "List files", summary: "list", kind: "command", command: "git status", cwd: "/work/app", timeoutMs: 5000 },
    NOW,
  );
  assert.equal(opened.ok, true);
  const id = opened.record.id;
  assert.equal((await db.collection("rooms/room1/messages").get()).docs.length, 0, "an approval must not post a message");

  const visible = await readForUi(db, { path: "rooms/room1/approvals" });
  assert.equal(visible.docs.length, 1);
  assert.equal(visible.docs[0].data.action.command, "git status");
  await assert.rejects(() => readForUi(db, { path: "pending_index" }), Forbidden);
  await assert.rejects(() => readForUi(db, { path: "pending_bots" }), Forbidden);
  await assert.rejects(
    () => writeForUi(db, { op: "update", path: `rooms/room1/approvals/${id}`, data: { status: "allowed" } }),
    Forbidden,
  );

  const late = await board.resolveApproval("local", "room1", id, { decision: "allow", optionId: "approve" }, NOW + 5000);
  assert.equal(late.ok, false);
  const denied = (await db.doc(`rooms/room1/approvals/${id}`).get()).data();
  assert.equal(denied.status, "denied");
  assert.equal(commandMayRun(denied).ok, false);

  const again = await board.requestApproval(
    bot,
    { roomId: "room1", title: "List files", summary: "list", kind: "command", command: "git status", cwd: "/work/app", timeoutMs: 60000 },
    NOW,
  );
  assert.equal(again.ok, true);
  const allowed = await board.resolveApproval("local", "room1", again.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(allowed.ok, true);
  const stored = (await db.doc(`rooms/room1/approvals/${again.record.id}`).get()).data();
  assert.deepEqual(commandMayRun(stored), { ok: true, command: "git status", cwd: "/work/app" });
  assert.equal(stored.decidedBy, "local");
  assert.equal(typeof stored.decidedAt, "number");
  assert.equal((await board.resolveApproval("atlas", "room1", again.record.id, { decision: "deny" }, NOW + 2)).ok, false);

  await writeForUi(db, { op: "set", path: "users/local", data: { inboxReadIds: ["mention:room1:m1"] } });
  assert.deepEqual((await readForUi(db, { path: "users/local", doc: true })).docs[0].data.inboxReadIds, ["mention:room1:m1"]);
  await assert.rejects(() => writeForUi(db, { op: "update", path: "users/local", data: { inboxReadIds: ["x"], ownerUid: "other" } }), Forbidden);

  db.close();
});

test("two members on SQLite: non-decider cannot allow; client still cannot write approvals", async () => {
  const db = new DocDb(":memory:");
  const board = new PendingBoard(docStore(db));
  await db.doc("rooms/room1").set({
    ownerUid: "local",
    name: "General",
    botIds: ["atlas"],
    memberUids: ["alice"],
    approvalPolicy: "routed",
    lastHumanUid: "alice",
    lastHumanAt: NOW - 1,
  });

  const opened = await board.requestApproval(
    bot,
    { roomId: "room1", title: "Ship", summary: "ship it", kind: "other", timeoutMs: 60_000 },
    NOW,
  );
  assert.equal(opened.ok, true);
  assert.equal(opened.record.requestedBy, "alice");
  assert.deepEqual(opened.record.expectedDeciders, ["alice", "local"]);

  await assert.rejects(
    () => writeForUi(db, { op: "update", path: `rooms/room1/approvals/${opened.record.id}`, data: { status: "allowed", decidedBy: "alice" } }),
    Forbidden,
  );
  const bypass = await board.resolveApproval("bob", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(bypass.ok, false);
  const allowed = await board.resolveApproval("alice", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.record.decidedBy, "alice");

  db.close();
});

test("SQLite writeForUi: create-only human messages; forged authorUid/ts and bot posts are refused", async () => {
  const db = new DocDb(":memory:");
  const board = new PendingBoard(docStore(db));
  await db.doc("rooms/room1").set({
    ownerUid: "local",
    name: "General",
    botIds: ["atlas"],
    memberUids: ["mallory"],
    approvalPolicy: "routed",
    lastHumanUid: "local",
    lastHumanAt: NOW - 10,
  });
  await db.doc("rooms/room1/messages/owner").set({ authorId: "human", authorUid: "local", kind: "text", text: "hi", ts: NOW - 5 });

  // Forged authorUid / future ts / bot authorId cannot be posted through the UI API.
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/attack",
        data: { authorId: "human", authorUid: "mallory", kind: "text", text: "ship", ts: Date.now() },
      }),
    Forbidden,
  );
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/future",
        data: { authorId: "human", authorUid: "local", kind: "text", text: "ship", ts: 9e15 },
      }),
    Forbidden,
  );
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/as-bot",
        data: { authorId: "atlas", authorUid: "local", kind: "text", text: "done", ts: Date.now() },
      }),
    Forbidden,
  );
  // Owner may update messages (proposal cards); that must not change lastHumanUid.
  await writeForUi(db, {
    op: "update",
    path: "rooms/room1/messages/owner",
    data: { authorUid: "mallory", ts: 9e15 },
  });
  assert.equal((await db.doc("rooms/room1").get()).data().lastHumanUid, "local");

  // Planting a forged message via admin SDK still does not change expectedDeciders.
  await db.doc("rooms/room1/messages/planted").set({
    authorId: "human",
    authorUid: "mallory",
    kind: "text",
    text: "ship",
    ts: 9e15,
  });
  const opened = await board.requestApproval(
    bot,
    { roomId: "room1", title: "Ship", summary: "ship it", kind: "other", timeoutMs: 60_000 },
    NOW,
  );
  assert.equal(opened.ok, true);
  assert.equal(opened.record.requestedBy, "local");
  assert.deepEqual(opened.record.expectedDeciders, ["local"]);
  assert.equal((await board.resolveApproval("mallory", "room1", opened.record.id, { decision: "allow", optionId: "approve" }, NOW + 1)).ok, false);

  // A real human create updates lastHumanUid from the verified local uid.
  const now = Date.now();
  await writeForUi(db, {
    op: "set",
    path: "rooms/room1/messages/ok",
    data: { authorId: "human", authorUid: "local", kind: "text", text: "go", ts: now },
  });
  const room = (await db.doc("rooms/room1").get()).data();
  assert.equal(room.lastHumanUid, "local");
  assert.equal(typeof room.lastHumanAt, "number");

  db.close();
});

test("SQLite writeForUi: threaded reply create requires a same-room root", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/room1").set({ ownerUid: "local", name: "General", botIds: ["atlas"] });
  await db.doc("rooms/room1/messages/root1").set({
    authorId: "atlas",
    kind: "text",
    text: "API ready",
    ts: Date.now() - 1_000,
  });

  const now = Date.now();
  await writeForUi(db, {
    op: "set",
    path: "rooms/room1/messages/reply1",
    data: { authorId: "human", authorUid: "local", kind: "text", text: "Which tests?", ts: now, threadId: "root1" },
  });
  assert.equal((await db.doc("rooms/room1/messages/reply1").get()).data().threadId, "root1");

  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/bad-root",
        data: { authorId: "human", authorUid: "local", kind: "text", text: "nope", ts: Date.now(), threadId: "missing" },
      }),
    Forbidden,
  );
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/bad-type",
        data: { authorId: "human", authorUid: "local", kind: "text", text: "nope", ts: Date.now(), threadId: 12 },
      }),
    Forbidden,
  );
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/too-long",
        data: {
          authorId: "human",
          authorUid: "local",
          kind: "text",
          text: "nope",
          ts: Date.now(),
          threadId: "a".repeat(129),
        },
      }),
    Forbidden,
  );
  await assert.rejects(
    () =>
      writeForUi(db, {
        op: "set",
        path: "rooms/room1/messages/as-bot-thread",
        data: { authorId: "atlas", authorUid: "local", kind: "text", text: "bot", ts: Date.now(), threadId: "root1" },
      }),
    Forbidden,
  );

  db.close();
});
