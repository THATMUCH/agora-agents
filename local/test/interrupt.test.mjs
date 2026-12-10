// Interrupt must bump the turn on the server and post the system note there
// (client create rules refuse authorId orchestrator / kind system).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));
const dir = mkdtempSync(join(tmpdir(), "salon-interrupt-"));
const server = await startServer({ dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0 });

after(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const cookie = () => `${server.cookieName}=${server.uiToken}`;
const ui = async (path, body) => {
  const res = await fetch(server.origin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie() },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

test("interruptRoom callable returns the floor and posts a server system message", async () => {
  const created = await ui("/api/call/createRoom", { name: "Interrupt" });
  assert.equal(created.status, 200);
  const roomId = created.body.data.id;

  await server.db.doc(`rooms/${roomId}`).update({
    turn: { state: "waiting_bot", speakerId: "atlas", instruction: "go", epoch: 5, turnsSinceHuman: 1 },
  });

  // Client create of an orchestrator/system note is refused (mirrors Firestore rules).
  assert.equal(
    (
      await ui("/api/db/write", {
        op: "set",
        path: `rooms/${roomId}/messages/fake-interrupt`,
        data: {
          authorId: "orchestrator",
          kind: "system",
          text: "tour interrompu",
          ts: Date.now(),
        },
      })
    ).status,
    403,
  );

  const interrupted = await ui("/api/call/interruptRoom", { roomId });
  assert.equal(interrupted.status, 200);
  assert.equal(interrupted.body.data.ok, true);
  assert.equal(interrupted.body.data.skipped, false);
  assert.equal(interrupted.body.data.epoch, 6);

  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.equal(room.turn.state, "waiting_human");
  assert.equal(room.turn.speakerId, null);
  assert.equal(room.turn.epoch, 6);

  const messages = (await ui("/api/db/query", { path: `rooms/${roomId}/messages` })).body.docs;
  const note = messages.find((m) => m.data.kind === "system");
  assert.ok(note);
  assert.equal(note.data.authorId, "orchestrator");
  assert.match(note.data.text, /tour interrompu/);

  const again = await ui("/api/call/interruptRoom", { roomId });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.skipped, true);
  assert.equal(
    (await ui("/api/db/query", { path: `rooms/${roomId}/messages` })).body.docs.filter((m) => m.data.kind === "system").length,
    1,
  );
});

test("interruptRoom clears queuedHuman and steers in the same transaction", async () => {
  const created = await ui("/api/call/createRoom", { name: "Interrupt Queue" });
  const roomId = created.body.data.id;
  await server.db.doc(`rooms/${roomId}`).update({
    turn: {
      state: "waiting_bot",
      speakerId: "atlas",
      epoch: 2,
      queuedHuman: [{ id: "q1", text: "later", authorUid: "local", ts: 1 }],
      steers: [{ id: "s1", text: "note", authorUid: "local", ts: 1 }],
    },
  });
  const interrupted = await ui("/api/call/interruptRoom", { roomId });
  assert.equal(interrupted.status, 200);
  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.deepEqual(room.turn.queuedHuman, []);
  assert.deepEqual(room.turn.steers, []);
});

test("sendWhileBusy queues with authorUid; client cannot write turn.*", async () => {
  const created = await ui("/api/call/createRoom", { name: "Busy Queue" });
  const roomId = created.body.data.id;
  await server.db.doc(`rooms/${roomId}`).update({
    turn: { state: "waiting_bot", speakerId: "atlas", epoch: 1, turnsSinceHuman: 0 },
  });

  assert.equal(
    (
      await ui("/api/db/write", {
        op: "update",
        path: `rooms/${roomId}`,
        data: { "turn.queuedHuman": [{ id: "x", text: "nope", authorUid: "local", ts: 1 }] },
      })
    ).status,
    403,
  );

  const queued = await ui("/api/call/sendWhileBusy", { roomId, mode: "queue", text: "after the reply" });
  assert.equal(queued.status, 200, JSON.stringify(queued.body));
  assert.equal(queued.body.data.ok, true);
  assert.equal(queued.body.data.action, "queued");

  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.equal(room.turn.queuedHuman.length, 1);
  assert.equal(room.turn.queuedHuman[0].text, "after the reply");
  assert.equal(room.turn.queuedHuman[0].authorUid, "local");

  // Still busy until interrupt — second item ok
  const second = await ui("/api/call/sendWhileBusy", { roomId, mode: "queue", text: "and this" });
  assert.equal(second.status, 200);

  await ui("/api/call/interruptRoom", { roomId });
  const after = await ui("/api/call/sendWhileBusy", { roomId, mode: "queue", text: "not busy" });
  assert.equal(after.status, 400);
  assert.equal(after.body.error?.code, "failed-precondition");
});

test("sendWhileBusy steers an MCP speaker; busyInputDefault is validated", async () => {
  const created = await ui("/api/call/createRoom", { name: "Busy Steer" });
  const roomId = created.body.data.id;
  await server.db.doc(`bots/atlas`).set({ ownerUid: "local", name: "Atlas", mode: "mcp" });
  await server.db.doc(`rooms/${roomId}`).update({
    botIds: ["atlas"],
    turn: { state: "waiting_bot", speakerId: "atlas", epoch: 1 },
  });

  const steered = await ui("/api/call/sendWhileBusy", { roomId, mode: "steer", text: "nudge the bot" });
  assert.equal(steered.status, 200, JSON.stringify(steered.body));
  assert.equal(steered.body.data.action, "steer");
  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.equal(room.turn.steers[0].text, "nudge the bot");
  assert.equal(room.turn.steers[0].authorUid, "local");

  assert.equal((await ui("/api/db/write", { op: "update", path: `rooms/${roomId}`, data: { busyInputDefault: "nope" } })).status, 403);
  assert.equal((await ui("/api/db/write", { op: "update", path: `rooms/${roomId}`, data: { busyInputDefault: "queue" } })).status, 200);
});

test("sendWhileBusy refuses a full steer list, a full queue, and an unknown threadId", async () => {
  const created = await ui("/api/call/createRoom", { name: "Busy Caps" });
  const roomId = created.body.data.id;
  const steers = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, text: `n${i}`, authorUid: "local", ts: i }));
  await server.db.doc(`rooms/${roomId}`).update({
    turn: { state: "waiting_bot", speakerId: "atlas", epoch: 1, steers },
  });
  const fullSteer = await ui("/api/call/sendWhileBusy", { roomId, mode: "steer", text: "overflow" });
  assert.equal(fullSteer.status, 429);
  assert.equal(fullSteer.body.error?.code, "resource-exhausted");
  assert.deepEqual(fullSteer.body.error?.details, { reason: "steer-full" });

  const queue = Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, text: `t${i}`, authorUid: "local", ts: i }));
  await server.db.doc(`rooms/${roomId}`).update({
    turn: { state: "waiting_bot", speakerId: "atlas", epoch: 2, steers: [], queuedHuman: queue },
  });
  const fullQueue = await ui("/api/call/sendWhileBusy", { roomId, mode: "queue", text: "overflow" });
  assert.equal(fullQueue.status, 429);
  assert.equal(fullQueue.body.error?.code, "resource-exhausted");
  assert.deepEqual(fullQueue.body.error?.details, { reason: "queue-full" });

  await server.db.doc(`rooms/${roomId}`).update({
    turn: { state: "waiting_bot", speakerId: "atlas", epoch: 3, steers: [], queuedHuman: [] },
  });
  const missing = await ui("/api/call/sendWhileBusy", {
    roomId,
    mode: "queue",
    text: "orphan reply",
    threadId: "doesNotExistInThisRoom",
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error?.code, "invalid-argument");
  assert.deepEqual(missing.body.error?.details, { reason: "unknown-thread" });
});
