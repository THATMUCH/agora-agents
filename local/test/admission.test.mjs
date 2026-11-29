// Room and bot admission limits, through the local server (after `npm run local:build`).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.ROOM_ADMISSION_BUDGET = "2";
process.env.BOT_ADMISSION_BUDGET = "2";
process.env.ADMISSION_WINDOW_MS = String(60 * 60 * 1000);

const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));
const dir = mkdtempSync(join(tmpdir(), "salon-admission-"));
const server = await startServer({ dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0 });

after(async () => {
  delete process.env.ROOM_ADMISSION_BUDGET;
  delete process.env.BOT_ADMISSION_BUDGET;
  delete process.env.ADMISSION_WINDOW_MS;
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

test("new rooms and new bots stop at the budget; a repeat and the prepared room do not count", async () => {
  assert.equal((await ui("/api/call/createRoom", { name: "   " })).status, 400);
  assert.equal((await ui("/api/call/createRoom", { name: "Nope", botIds: ["bad id"] })).status, 400);
  assert.equal((await ui("/api/db/query", { path: "admission_counters" })).status, 403);

  const general = await ui("/api/call/createRoom", { name: "  # général " });
  assert.equal(general.status, 409);
  assert.equal(general.body.error.message, "Un autre salon porte déjà ce nom.");

  const alpha = await ui("/api/call/createRoom", { name: "  Alpha  ", botIds: ["atlas"] });
  assert.equal(alpha.status, 200);
  assert.equal(typeof alpha.body.data.id, "string");
  const duplicate = await ui("/api/call/createRoom", { name: "  # alpha " });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.message, "Un autre salon porte déjà ce nom.");
  const duplicateWrite = await ui("/api/db/write", { op: "set", path: "rooms/copy", data: { ownerUid: "local", name: "ALPHA" } });
  assert.equal(duplicateWrite.status, 409);
  assert.equal(duplicateWrite.body.error.message, "Un autre salon porte déjà ce nom.");
  const beta = await ui("/api/call/createRoom", { name: "# Beta" });
  assert.equal(beta.status, 200);
  const gamma = await ui("/api/call/createRoom", { name: "Gamma" });
  assert.equal(gamma.status, 429);
  assert.match(gamma.body.error.message, /salons/);
  assert.equal((await ui("/api/db/write", { op: "set", path: "rooms/extra", data: { ownerUid: "local", name: "Extra" } })).status, 429);

  const names = (await ui("/api/db/query", { path: "rooms" })).body.docs.map((d) => d.data.name).sort();
  assert.deepEqual(names, ["Alpha", "Beta", "Général"]);
  const alphaDoc = (await ui("/api/db/query", { path: "rooms" })).body.docs.find((d) => d.data.name === "Alpha");
  assert.deepEqual(alphaDoc.data.botIds, ["atlas"]);

  await server.agents.issue("Un", "", "session");
  await server.agents.issue("Deux", "rôle", "distant");
  await assert.rejects(() => server.agents.issue("Trois", "", "session"), /bots admis/);
  const again = await server.agents.issue("Un", "", "session");
  assert.equal(typeof again.token, "string");

  const blocked = await ui("/api/call/createBotLink", { name: "Quatre" });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error.message, /bots admis/);
  const relink = await ui("/api/call/createBotLink", { name: "Deux" });
  assert.equal(relink.status, 200);
  assert.match(relink.body.data.url, /\/mcp\/sab_/);
});
