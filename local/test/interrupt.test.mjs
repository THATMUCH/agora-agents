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
