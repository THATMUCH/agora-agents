// De bout en bout, par le réseau local : un bot se connecte (OAuth), parle dans le salon (MCP), Maestro anime avec une
// IA factice sur cette machine, les données survivent au redémarrage et le lanceur réveille le bot.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = require(join(here, "..", "dist", "app", "server.cjs"));

const dir = mkdtempSync(join(tmpdir(), "salon-e2e-"));
const asked = [];
const fakeAi = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const { messages } = JSON.parse(raw);
    const [system, user] = messages.map((m) => m.content);
    const input = JSON.parse(user);
    const summary = system.includes("Rédige la synthèse");
    asked.push(summary ? "synthese" : "route");
    const answers = input.messages.filter((m) => m.text.startsWith("Réponse"));
    const replies = answers.length;
    const bot = input.agents.find((a) => a.name !== answers.at(-1)?.author) ?? input.agents[0];
    const content = summary
      ? { next: null, summary: "Le test est passé.", proposals: ["Garder le mode local"], tasks: [] }
      : { next: replies < 2 ? bot.id : null, reason: "test", say: replies < 2 ? `@${bot.name}, réponds.` : "" };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  });
});
await new Promise((r) => fakeAi.listen(0, "127.0.0.1", r));
const env = { AI_PROVIDER: "openai", AI_MODEL: "factice", AI_BASE_URL: `http://127.0.0.1:${fakeAi.address().port}/v1` };
const uiDir = join(here, "..", "dist", "app", "ui");
const authorizeRequests = [];
const start = (port = 0) => startServer({ dataDir: dir, uiDir, port, env, onAuthorizeRequest: (u) => authorizeRequests.push(u) });

let server = await start();
let client;
after(async () => {
  await client?.close().catch(() => {});
  await server.close();
  fakeAi.close();
  rmSync(dir, { recursive: true, force: true });
});

const cookie = () => `${server.cookieName}=${server.uiToken}`;
const ui = async (path, body, headers = {}) => {
  const res = await fetch(server.origin + path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie(), ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const query = async (path, extra = {}) => (await ui("/api/db/query", { path, ...extra })).body.docs;
const until = async (what, probe) => {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`attente dépassée : ${what}`);
};
const rawStatus = (headers) =>
  new Promise((done) => request({ host: "127.0.0.1", port: server.port, path: "/.well-known/oauth-authorization-server", headers }, (r) => (r.resume(), done(r.statusCode))).end());
const tool = async (name, args = {}, bot = client) => JSON.parse((await bot.callTool({ name, arguments: args })).content[0].text);
let tokens;
let botId;
let roomId;

test("l'interface est réservée à l'application ; les sites web sont refusés", async () => {
  assert.equal((await ui("/api/db/query", { path: "rooms" }, { Cookie: "" })).status, 401);
  assert.equal((await ui("/api/db/query", { path: "rooms" }, { Cookie: `${server.cookieName}=${"0".repeat(64)}` })).status, 401);
  assert.equal((await ui("/api/db/query", { path: "rooms" }, { Origin: "https://exemple.test" })).status, 403);
  assert.equal(await rawStatus({ Host: "exemple.test" }), 403, "un autre nom de domaine pointant ici est refusé");
  assert.equal(await rawStatus({}), 200);
  const home = await (await fetch(server.origin)).text();
  assert.doesNotMatch(home, /id="root"/);
  const withCookie = await (await fetch(server.origin, { headers: { Cookie: cookie() } })).text();
  assert.match(withCookie, /id="root"/);
  assert.doesNotMatch(withCookie, /googleapis/);
  assert.equal((await fetch(`${server.origin}/ui-login?key=faux`, { redirect: "manual" })).status, 403);
  assert.equal((await fetch(`${server.origin}/..%2f..%2fsalon.db`, { headers: { Cookie: cookie() } })).headers.get("content-type"), "text/html; charset=utf-8");
});

test("jetons et écritures sensibles hors d'atteinte de l'interface", async () => {
  for (const path of ["oauth_tokens", "launcher_tokens", "users"]) assert.equal((await ui("/api/db/query", { path })).status, 403, path);
  const rooms = await query("rooms");
  assert.equal(rooms[0].data.name, "Général");
  roomId = rooms[0].id;
  assert.equal((await ui("/api/db/write", { op: "set", path: "bots/pirate", data: {} })).status, 403);
  assert.equal((await ui("/api/db/write", { op: "update", path: `rooms/${roomId}`, data: { ownerUid: "autre" } })).status, 403);
  assert.equal((await ui("/api/db/write", { op: "delete", path: `rooms/${roomId}` })).status, 403);
  assert.equal((await ui("/api/call/joinSalon", {})).body.data.member, true);
});

test("un bot se connecte comme sur le site : découverte, inscription, autorisation dans l'application, jetons", async () => {
  const anonymous = await fetch(`${server.origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(anonymous.status, 401);
  assert.match(anonymous.headers.get("www-authenticate"), /oauth-protected-resource/);
  const meta = await (await fetch(`${server.origin}/.well-known/oauth-authorization-server`)).json();
  assert.equal(meta.issuer, server.origin);
  const redirect_uri = "http://127.0.0.1:8765/callback";
  const registered = await (await fetch(meta.registration_endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Testeur", redirect_uris: [redirect_uri] }) })).json();
  const verifier = randomBytes(32).toString("base64url");
  const params = { client_id: registered.client_id, redirect_uri, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" };
  const browser = await (await fetch(`${meta.authorization_endpoint}?${new URLSearchParams(params)}`)).text();
  assert.match(browser, /Retourne dans l'application/);
  assert.equal(authorizeRequests.length, 1);
  assert.equal((await ui("/api/call/oauthApprove", { ...params, bot_name: "Testeur" }, { Cookie: "" })).status, 401, "le navigateur seul ne peut pas autoriser");
  const refused = await ui("/api/call/oauthApprove", { ...params, redirect_uri: "https://ailleurs.test/cb", bot_name: "Testeur" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error.message, /redirect_uri/);
  // L'onglet recharge en attendant : la demande n'est affichée qu'une fois dans l'application.
  const tab = (p) => fetch(`${meta.authorization_endpoint}?${new URLSearchParams(p)}`, { redirect: "manual" });
  assert.match(await (await tab(params)).text(), /http-equiv="refresh"/);
  assert.equal(authorizeRequests.length, 1);
  const approved = (await ui("/api/call/oauthApprove", { ...params, bot_name: "Testeur" })).body.data;
  assert.equal(approved.handledByBrowser, true);
  botId = approved.botId;
  // C'est l'onglet qui rend la réponse au bot.
  const back = await tab(params);
  assert.equal(back.status, 303);
  assert.equal(back.headers.get("location"), approved.redirectUrl);
  const code = new URL(back.headers.get("location")).searchParams.get("code");
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri, client_id: registered.client_id, code_verifier: verifier });
  tokens = await (await fetch(meta.token_endpoint, { method: "POST", body: form })).json();
  assert.match(tokens.access_token, /^sab_/);
});

test("refus dans l'application : l'onglet rend le refus au bot ; sans onglet, rien ne change", async () => {
  const redirect_uri = "http://127.0.0.1:8765/callback";
  const registered = await (await fetch(`${server.origin}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Refusé", redirect_uris: [redirect_uri] }) })).json();
  const params = { client_id: registered.client_id, redirect_uri, response_type: "code", state: "s1", code_challenge: createHash("sha256").update("verificateur-de-test-assez-long-pour-pkce-0123").digest("base64url"), code_challenge_method: "S256" };
  const without = (await ui("/api/call/oauthPrepare", params)).body.data;
  assert.match(without.denyUrl, /^http:\/\/127\.0\.0\.1:8765\/callback\?error=access_denied/);
  const tab = () => fetch(`${server.origin}/authorize?${new URLSearchParams(params)}`, { redirect: "manual" });
  assert.equal((await tab()).status, 200);
  const prepared = (await ui("/api/call/oauthPrepare", params)).body.data;
  assert.ok(prepared.denyUrl.startsWith(`${server.origin}/refuser?`));
  assert.equal((await fetch(prepared.denyUrl, { redirect: "manual" })).status, 200, "sans le laissez-passer, impossible de refuser à ta place");
  assert.equal((await tab()).status, 200);
  const refused = await fetch(prepared.denyUrl, { headers: { Cookie: cookie() }, redirect: "manual" });
  assert.equal(refused.headers.get("location"), "/");
  assert.equal((await tab()).headers.get("location"), without.denyUrl);
});

test("une conversation complète : demande, relais par Maestro, réponses du bot, synthèse et carte à valider", async () => {
  client = new Client({ name: "testeur", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
  assert.ok((await client.listTools()).tools.some((t) => t.name === "next_turn"));
  // Second bot, branché par un lien avec jeton (pour les IA sans connexion automatique).
  const link = (await ui("/api/call/createBotLink", { name: "Relecteur" })).body.data.url;
  assert.ok(link.startsWith(`${server.origin}/mcp/sab_`));
  const other = new Client({ name: "relecteur", version: "1" });
  await other.connect(new StreamableHTTPClientTransport(new URL(link)));
  after(() => other.close().catch(() => {}));
  await tool("read_room"); // chaque bot se signale : il est « en ligne »
  await tool("read_room", {}, other);

  const events = await fetch(`${server.origin}/api/events`, { headers: { Cookie: cookie() } });
  const reader = events.body.getReader();
  await ui("/api/db/write", {
    op: "set",
    path: `rooms/${roomId}/messages/demande`,
    data: { authorId: "human", authorUid: "local", kind: "text", text: "Vérifie le mode local.", ts: Date.now() },
  });
  let stream = "";
  await until("signal en direct", async () => {
    stream += new TextDecoder().decode((await reader.read()).value);
    return stream.includes(`rooms/${roomId}/messages`);
  });
  await reader.cancel();

  const bots = [client, other];
  for (const n of [1, 2]) {
    const { bot, turn } = await until(`tour ${n}`, async () => {
      const turns = await Promise.all(bots.map(async (bot) => ({ bot, turn: await tool("next_turn", { wait_seconds: 1 }, bot) })));
      return turns.find((t) => t.turn.your_turn);
    });
    assert.match(turn.instruction, /réponds/);
    assert.equal((await tool("post", { text: `Réponse ${n}` }, bot)).ok, true);
  }
  const card = await until("carte à valider", async () => (await query(`rooms/${roomId}/messages`, { orderBy: ["ts", "asc"] })).find((m) => m.data.kind === "proposal"));
  assert.equal(card.data.text, "Garder le mode local");
  assert.ok(asked.includes("route") && asked.includes("synthese"));
  const memory = await query(`rooms/${roomId}/memory`);
  assert.equal(memory[0].data.text, "Synthèse : Le test est passé.");
  const health = await query("users/local", { doc: true });
  assert.equal(health[0].data.orchestrator.error ?? null, null);
});

test("demande de validation : le bot attend, seul l'écran du salon peut la trancher, une seule fois", async () => {
  const command = { room_id: roomId, title: "État du dépôt", summary: "Avant de fusionner.", kind: "command", command: "git status", cwd: "/work/app" };
  const opened = await tool("request_approval", { ...command, wait_seconds: 1 });
  assert.equal(opened.status, "pending");
  // La requête que fait l'interface.
  const [shown] = await query(`rooms/${roomId}/approvals`, { orderBy: ["createdAt", "desc"], limit: 50 });
  assert.equal(shown.id, opened.approvalId);
  assert.deepEqual([shown.data.agentId, shown.data.action.command, shown.data.action.cwd], [botId, "git status", "/work/app"]);
  const answer = { kind: "approval", roomId, id: opened.approvalId, decision: { decision: "allow", optionId: "approve" } };
  assert.equal((await ui("/api/call/resolvePending", answer, { Cookie: "", Authorization: `Bearer ${tokens.access_token}` })).status, 401, "le jeton d'un bot ne permet pas de valider");
  assert.equal((await ui("/api/call/resolvePending", answer)).status, 200);
  const result = await tool("request_approval", { room_id: roomId, approval_id: opened.approvalId });
  assert.deepEqual([result.status, result.command, result.cwd], ["allowed", "git status", "/work/app"]);
  const again = await ui("/api/call/resolvePending", { ...answer, decision: { decision: "deny" } });
  assert.equal(again.body.error.code, "failed-precondition");
});

test("après redémarrage : historique intact, le bot toujours connecté", async () => {
  await client.close();
  const port = server.port;
  const before = (await query(`rooms/${roomId}/messages`)).length;
  await server.close();
  server = await start(port);
  // Les connexions gardées ouvertes vers l'ancien serveur sont mortes : on attend la première requête qui passe.
  await until("redémarrage", () => query("rooms").catch(() => null));
  assert.equal((await query(`rooms/${roomId}/messages`)).length, before);
  assert.equal((await query("rooms")).length, 1);
  client = new Client({ name: "testeur", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.origin}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
  assert.ok((await tool("read_room")).transcript.length > 0);
});

test("le lanceur intégré réveille le bot avec la commande de CE fichier, sans lui donner son jeton", async () => {
  const proof = join(dir, "reveil.json");
  const config = join(dir, "lanceur.json");
  const command = [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(proof)}, JSON.stringify({ jeton: !!process.env.SALON_LAUNCHER_TOKEN }))`];
  writeFileSync(config, JSON.stringify({ bots: { [botId]: { cwd: dir, command } } }));
  const token = await server.launcherToken();
  const child = spawn(process.execPath, [join(here, "..", "dist", "app", "launcher.mjs")], {
    env: { ...process.env, HOME: dir, SALON_LAUNCHER_CONFIG: config, SALON_LAUNCHER_URL: server.origin, SALON_LAUNCHER_TOKEN: token },
    stdio: "ignore",
  });
  try {
    assert.equal((await ui("/api/call/requestWake", { botId, action: "start" })).status, 200);
    await until("réveil", async () => {
      await new Promise((r) => setTimeout(r, 100));
      return existsSync(proof) && (await query("bots")).find((b) => b.id === botId)?.data.wake?.state === "started";
    });
    assert.deepEqual(JSON.parse(readFileSync(proof, "utf8")), { jeton: false });
  } finally {
    child.kill("SIGTERM");
  }
});
