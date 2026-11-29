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

test("owner can archive, restore, and delete a room with cascade; direct delete stays forbidden", async () => {
  const created = await ui("/api/call/createRoom", { name: "Temp" });
  assert.equal(created.status, 200);
  const roomId = created.body.data.id;
  assert.equal(typeof roomId, "string");

  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/messages/m1`, data: { authorId: "human", text: "hi", ts: 1 } });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/memory/f1`, data: { text: "fact", source: "human", ts: 1 } });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/skills/s1`, data: { name: "s", description: "d", owner: "human", ts: 1 } });
  await ui("/api/db/write", { op: "set", path: `rooms/${roomId}/tasks/t1`, data: { title: "t", owner: "human", status: "todo", ts: 1 } });

  assert.equal((await ui("/api/db/write", { op: "delete", path: `rooms/${roomId}` })).status, 403);

  const archived = await ui("/api/call/archiveRoom", { roomId });
  assert.equal(archived.status, 200);
  assert.equal(typeof archived.body.data.archivedAt, "number");
  const afterArchive = (await rooms()).find((d) => d.id === roomId);
  assert.ok(afterArchive.data.archivedAt > 0);

  const foreign = await ui("/api/call/archiveRoom", { roomId: "nope" });
  assert.equal(foreign.status, 400);

  const restored = await ui("/api/call/unarchiveRoom", { roomId });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.archivedAt, null);

  await ui("/api/call/archiveRoom", { roomId });
  const deleted = await ui("/api/call/deleteRoom", { roomId });
  assert.equal(deleted.status, 200);
  assert.equal((await rooms()).some((d) => d.id === roomId), false);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/messages`, doc: false })).body.docs.length, 0);
  assert.equal((await ui("/api/db/query", { path: `rooms/${roomId}/memory` })).body.docs.length, 0);

  const alone = (await rooms())[0];
  assert.ok(alone, "Général remains");
  const refuseLast = await ui("/api/call/deleteRoom", { roomId: alone.id });
  assert.equal(refuseLast.status, 400);
  assert.match(refuseLast.body.error.message, /seul salon/);
});
