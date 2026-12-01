// De bout en bout : un bot propose une commande par MCP, seul le panneau la lance, le salon en garde la trace ;
// un bot non activé, un bot distant ou un salon sans panneau n'ont pas l'outil.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer, PanelController, Terminal, logLine } = require(join(here, "..", "dist", "app", "server.cjs"));

const dir = realpathSync(mkdtempSync(join(tmpdir(), "salon-commandes-")));
const project = join(dir, "projet");
mkdirSync(project);
const terminal = new Terminal({ env: { HOME: dir }, path: () => "/usr/bin:/bin" });
const uiDir = join(here, "..", "dist", "app", "ui");
const server = await startServer({ dataDir: join(dir, "donnees"), uiDir, port: 0, env: {}, terminal });
// Le panneau, avec une horloge en avance : le délai avant le clic est testé à part.
let later = 0;
const panel = new PanelController({ terminal, now: () => Date.now() + (later += 10_000), bots: () => server.agents.localBots(), pickFolder: async () => project });
const clients = [];
let door;
after(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  terminal.close();
  await door?.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const ui = async (path, body) => (await fetch(server.origin + path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `${server.cookieName}=${server.uiToken}` }, body: JSON.stringify(body) })).json();
const connect = async (url, token) => {
  const client = new Client({ name: "bot", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), token ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } } : undefined));
  clients.push(client);
  return client;
};
const tools = async (client) => (await client.listTools()).tools.map((t) => t.name);
const call = async (client, name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
const until = async (what, probe) => {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`attente dépassée : ${what}`);
};
const messages = async (roomId) => (await ui("/api/db/query", { path: `rooms/${roomId}/messages` })).docs.map((d) => d.data);

await ui("/api/call/joinSalon", {});
const roomId = (await ui("/api/db/query", { path: "rooms" })).docs[0].id;
const link = (await ui("/api/call/createBotLink", { name: "Atelier" })).data.url;
const bot = await connect(link);
const botId = (await server.agents.localBots()).find((b) => b.name === "Atelier").id;
const command = { room_id: roomId, command: "echo bonjour; touch trace", cwd: project, wait_seconds: 1 };

test("l'outil n'existe que pour un bot que l'humain a activé", async () => {
  assert.equal((await tools(bot)).includes("propose_command"), false);
  await panel.act("enable", botId);
  assert.equal((await tools(bot)).includes("propose_command"), true);
  await panel.act("disable", botId);
  assert.equal((await tools(bot)).includes("propose_command"), false);
  await panel.act("enable", botId);
});

test("ni une proposition ni une validation en base ne lancent quoi que ce soit", async () => {
  const proposed = await call(bot, "propose_command", command);
  assert.equal(proposed.status, "pending");
  assert.equal(proposed.exitCode, null);
  const asked = await call(bot, "request_approval", { room_id: roomId, title: "Toucher", summary: "trace", kind: "command", command: command.command, cwd: project, wait_seconds: 1 });
  await ui("/api/call/resolvePending", { kind: "approval", roomId, id: asked.approvalId, decision: { decision: "allow", optionId: "approve" } });
  assert.equal((await call(bot, "request_approval", { room_id: roomId, approval_id: asked.approvalId })).status, "allowed");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(existsSync(join(project, "trace")), false);
  assert.equal((await call(bot, "propose_command", { command_id: proposed.command_id, wait_seconds: 1 })).status, "pending");

  panel.shown();
  assert.equal((await panel.act("run", proposed.command_id)).ok, true);
  const done = await call(bot, "propose_command", { command_id: proposed.command_id });
  assert.deepEqual(done, { ok: true, command_id: proposed.command_id, status: "succeeded", exitCode: 0 }, "sans envoi, pas de sortie");
  assert.equal(existsSync(join(project, "trace")), true);

  const line = await until("trace dans le salon", async () => (await messages(roomId)).find((m) => m.text.startsWith("Terminal · ")));
  assert.equal(line.kind, "system");
  assert.equal(line.authorId, botId);
  assert.equal(line.text, `Terminal · Atelier : « ${command.command} » dans ${project} · réussie (code 0)`);
  assert.equal((await messages(roomId)).some((m) => m.text.includes("bonjour\n")), false, "la sortie n'est pas écrite dans le salon");

  await panel.act("share", proposed.command_id);
  const shared = await call(bot, "propose_command", { command_id: proposed.command_id });
  assert.equal(shared.exitCode, 0);
  // safeJsonStringify escapes controls (newline → \u000a) so the bot never sees raw C0 bytes.
  assert.equal(shared.output, "bonjour\\u000a");
});

test("un salon inconnu est refusé ; un refus laisse une trace", async () => {
  assert.equal((await call(bot, "propose_command", { ...command, room_id: "inconnu" })).ok, false);
  const proposed = await call(bot, "propose_command", { ...command, command: "false" });
  await panel.act("refuse", proposed.command_id);
  assert.equal((await call(bot, "propose_command", { command_id: proposed.command_id })).status, "refused");
  assert.equal((await call(bot, "propose_command", { command_id: proposed.command_id })).exitCode, null);
  await until("trace du refus", async () => (await messages(roomId)).some((m) => m.text.endsWith("refusée, rien n'a été lancé")));

  // Optional cwd: omit → allowed folder; escape → refused (same realpath bound as #62).
  const omitted = await call(bot, "propose_command", { room_id: roomId, command: "true", wait_seconds: 1 });
  assert.equal(omitted.status, "pending");
  assert.equal(omitted.exitCode, null);
  await panel.act("refuse", omitted.command_id);
  assert.equal((await call(bot, "propose_command", { room_id: roomId, command: "true", cwd: join(project, ".."), wait_seconds: 1 })).ok, false);
});

test("un bot distant n'a l'outil ni par la porte ni sur cet ordinateur, même activé de force", async () => {
  const remote = await server.agents.issue("Lointain", "Distant", "distant");
  assert.equal(terminal.enable(remote.botId, project).ok, true);
  assert.equal((await panel.act("enable", remote.botId)).ok, false, "le panneau ne le propose pas");
  door = await server.openDoor();
  const outside = await connect(`http://127.0.0.1:${door.port}/mcp`, remote.token);
  assert.equal((await tools(outside)).includes("propose_command"), false);
  const inside = await connect(`${server.origin}/mcp`, remote.token);
  assert.equal((await tools(inside)).includes("propose_command"), false);
});

test("sans panneau (mode sans fenêtre), aucun bot n'a l'outil", async () => {
  const bare = await startServer({ dataDir: join(dir, "sans-panneau"), uiDir, port: 0, env: {} });
  try {
    const url = (await (await fetch(`${bare.origin}/api/call/createBotLink`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `${bare.cookieName}=${bare.uiToken}` }, body: JSON.stringify({ name: "Seul" }) })).json()).data.url;
    const alone = new Client({ name: "seul", version: "1" });
    await alone.connect(new StreamableHTTPClientTransport(new URL(url)));
    assert.equal((await tools(alone)).includes("propose_command"), false);
    await alone.close();
  } finally {
    await bare.close();
  }
});

test("la ligne du journal dit ce qui s'est passé, jamais la sortie", () => {
  const base = { botName: "Atelier", command: "make", cwd: "/w", output: "secret", note: "", exitCode: 2, status: "failed" };
  assert.equal(logLine(base), "Terminal · Atelier : « make » dans /w · échouée (code 2)");
  assert.equal(logLine({ ...base, exitCode: null, note: "Arrêtée à ta demande." }), "Terminal · Atelier : « make » dans /w · échouée : Arrêtée à ta demande.");
  assert.equal(logLine({ ...base, status: "expired", exitCode: null }), "Terminal · Atelier : « make » dans /w · expirée, rien n'a été lancé");
  assert.equal(logLine({ ...base, status: "cancelled", exitCode: null }), "Terminal · Atelier : « make » dans /w · annulée, rien n'a été lancé");
});
