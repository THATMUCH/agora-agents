// Routines on the local server: create, schedule, signed webhook, replay, and a busy room.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = require(join(here, "..", "dist", "app", "server.cjs"));

const dir = mkdtempSync(join(tmpdir(), "salon-routines-"));
const uiDir = join(here, "..", "dist", "app", "ui");
let server = await startServer({ dataDir: dir, uiDir, port: 0, env: { AI_PROVIDER: "none" } });
after(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const cookie = () => `${server.cookieName}=${server.uiToken}`;
const call = async (name, body) => {
  const res = await fetch(`${server.origin}/api/call/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie() },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

const secret = "whsec_" + "e".repeat(16);
let roomId;
let routine;

test("the interface cannot read routines, and the owner can create one", async () => {
  assert.equal((await call("listRoutines", {})).status, 200);
  const listedRooms = await fetch(`${server.origin}/api/db/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie() },
    body: JSON.stringify({ path: "rooms" }),
  });
  roomId = (await listedRooms.json()).docs[0].id;
  assert.equal(
    (await fetch(`${server.origin}/api/db/query`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie() }, body: JSON.stringify({ path: "routines" }) })).status,
    403,
  );
  await server.db.doc("bots/atlas").set({ ownerUid: "local", name: "Atlas", lastSeen: Date.now() });
  const created = await call("createRoutine", {
    name: "Standup",
    roomId,
    botId: "atlas",
    prompt: "Fais le point.",
    trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" },
  });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  assert.equal(created.json.data.name, "Standup");
  assert.equal(JSON.stringify(created.json).includes("secret"), false);
});

test("a due schedule gives Atlas the floor and does not post as Atlas", async () => {
  await server.db.doc("bots/atlas").update({ lastSeen: Date.now() });
  const routines = await server.db.collection("routines").get();
  const doc = routines.docs[0];
  await doc.ref.update({ nextRunAt: Date.now() - 1000 });
  await server.runSchedules();
  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.equal(room.turn.speakerId, "atlas");
  assert.equal(room.turn.routineHold, true);
  assert.equal(room.turn.instruction, "Fais le point.");
  const messages = await server.db.collection(`rooms/${roomId}/messages`).get();
  assert.equal(messages.docs.some((d) => d.data().authorId === "atlas"), false);
  await server.db.doc(`rooms/${roomId}`).update({ "turn.state": "idle", "turn.speakerId": null, "turn.routineHold": false, "turn.instruction": null });
});

test("a signed webhook renders the prompt, a replay does nothing, and a bad signature is 401", async () => {
  const created = await call("createRoutine", {
    name: "PR",
    roomId,
    botId: "atlas",
    prompt: "PR : ${body.pull_request.title}",
    trigger: { type: "webhook", provider: "github", secret, match: 'body.action == "closed"' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  routine = created.json.data;
  assert.match(routine.webhookUrl, /\/routines\/hook\//);
  assert.equal(JSON.stringify(created.json).includes(secret), false);

  await server.db.doc("bots/atlas").update({ lastSeen: Date.now() });
  const body = JSON.stringify({ action: "closed", pull_request: { title: "Fix the door" } });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const post = (sig, delivery) =>
    fetch(routine.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig, "X-GitHub-Delivery": delivery, "X-GitHub-Event": "pull_request" },
      body,
    });

  assert.equal((await post("sha256=" + "ab".repeat(32), "bad-1")).status, 401);
  const before = (await server.db.doc(`rooms/${roomId}`).get()).data().turn.epoch ?? 0;
  assert.equal((await post(signature, "good-1")).status, 204);
  const room = (await server.db.doc(`rooms/${roomId}`).get()).data();
  assert.equal(room.turn.speakerId, "atlas");
  assert.equal(room.turn.instruction, "PR : Fix the door");
  assert.equal((await post(signature, "good-1")).status, 204);
  assert.equal((await server.db.doc(`rooms/${roomId}`).get()).data().turn.epoch, room.turn.epoch);
  assert.ok((room.turn.epoch ?? 0) > before);

  await server.db.doc(`rooms/${roomId}`).update({ "turn.state": "waiting_bot", "turn.speakerId": "atlas", "turn.routineHold": false });
  const busy = await post(signature, "good-2");
  assert.equal(busy.status, 503);
  assert.equal((await server.db.doc(`rooms/${roomId}`).get()).data().turn.routineHold, false);
});

test("pause and delete", async () => {
  assert.equal((await call("setRoutineEnabled", { id: routine.id, enabled: false })).status, 200);
  const paused = (await call("listRoutines", { roomId })).json.data.routines.find((r) => r.id === routine.id);
  assert.equal(paused.enabled, false);
  assert.equal((await call("deleteRoutine", { id: routine.id })).status, 200);
  assert.equal((await call("listRoutines", { roomId })).json.data.routines.some((r) => r.id === routine.id), false);
});
