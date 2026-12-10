// Archive and delete rooms through the local UI callables (after `npm run local:build`).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));
const dir = mkdtempSync(join(tmpdir(), "salon-rooms-lifecycle-"));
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
const rooms = async () => (await ui("/api/db/query", { path: "rooms" })).body.docs;

test("owner can archive, restore, and delete a room with cascade; archive first; last active kept", async () => {
  const created = await ui("/api/call/createRoom", { name: "Temp" });
  assert.equal(created.status, 200);
  const roomId = created.body.data.id;
  assert.equal(typeof roomId, "string");

  await ui("/api/db/write", {
    op: "set",
    path: `rooms/${roomId}/messages/m1`,
    data: { authorId: "human", authorUid: "local", kind: "text", text: "hi", ts: Date.now() },
  });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/memory/f1`, data: { text: "fact", source: "human", ts: 1 } });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/skills/s1`, data: { name: "s", description: "d", owner: "human", ts: 1 } });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/tasks/t1`, data: { title: "t", owner: "human", status: "todo", ts: 1 } });
  // Approvals/questions are server-written; seed via the admin store to assert cascade.
  await server.db.doc(`rooms/${roomId}/approvals/a1`).set({ kind: "approval", id: "a1", roomId, status: "pending" });
  await server.db.doc(`rooms/${roomId}/questions/q1`).set({ kind: "question", id: "q1", roomId, state: "pending" });
  await server.db.doc("bots/atlas").set({ ownerUid: "local", name: "Atlas", lastSeen: Date.now() });
  await server.db.doc("routines/r1").set({ ownerUid: "local", roomId, name: "Standup", botId: "atlas", prompt: "x", enabled: true, triggerType: "schedule", cron: "0 9 * * *", createdAt: 1 });

  assert.equal((await ui("/api/db/write", { op: "delete", path: `rooms/${roomId}` })).status, 403);

  // Delete without archive first.
  const premature = await ui("/api/call/deleteRoom", { roomId });
  assert.equal(premature.status, 400);
  assert.match(premature.body.error.message, /Archive/);

  // Bad id and missing room.
  assert.equal((await ui("/api/call/archiveRoom", { roomId: "../x" })).status, 400);
  assert.equal((await ui("/api/call/archiveRoom", { roomId: "nope" })).status, 404);

  const archived = await ui("/api/call/archiveRoom", { roomId });
  assert.equal(archived.status, 200);
  assert.equal(typeof archived.body.data.archivedAt, "number");
  const afterArchive = (await rooms()).find((d) => d.id === roomId);
  assert.ok(afterArchive.data.archivedAt > 0);
  assert.equal(afterArchive.data.turn?.state, "idle");
  assert.equal(afterArchive.data.turn?.speakerId, null);

  // Client writes under an archived room are refused.
  assert.equal(
    (
      await ui("/api/db/write", {
        op: "set",
        path: `rooms/${roomId}/messages/m2`,
        data: { authorId: "human", authorUid: "local", kind: "text", text: "no", ts: Date.now() },
      })
    ).status,
    403,
  );

  const restored = await ui("/api/call/unarchiveRoom", { roomId });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.archivedAt, null);

  await ui("/api/call/archiveRoom", { roomId });
  const deleted = await ui("/api/call/deleteRoom", { roomId });
  assert.equal(deleted.status, 200);
  assert.equal((await rooms()).some((d) => d.id === roomId), false);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/messages` })).body.docs.length, 0);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/memory` })).body.docs.length, 0);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/approvals` })).body.docs.length, 0);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/questions` })).body.docs.length, 0);
  assert.equal((await server.db.doc("routines/r1").get()).exists, false);

  const alone = (await rooms())[0];
  assert.ok(alone, "Général remains");
  // Cannot archive the last active room.
  const refuseArchive = await ui("/api/call/archiveRoom", { roomId: alone.id });
  assert.equal(refuseArchive.status, 400);
  assert.match(refuseArchive.body.error.message, /actif/);
  // Cannot delete the last active room (and it is not archived).
  const refuseLast = await ui("/api/call/deleteRoom", { roomId: alone.id });
  assert.equal(refuseLast.status, 400);
});
