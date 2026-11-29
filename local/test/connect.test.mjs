// Pas à pas : porte des bots distants, écoutes lancées par l'application, tunnel (après `npm run local:build`).
// Les programmes d'IA et le tunnel sont des doublures : rien ne sort de la machine.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(import.meta.url);
const { startServer, Sessions, claudeKind, readableError, startTunnel, findProgram } = require(join(here, "..", "dist", "app", "server.cjs"));

const dir = mkdtempSync(join(tmpdir(), "salon-pas-"));
let server = await startServer({ dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0 });
const door = await server.openDoor();
after(async () => {
  await door.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const rpc = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const knock = (port, { path = "/mcp", method = "POST", token, headers = {}, body = rpc } = {}) =>
  new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Host: "mot-au-hasard.trycloudflare.com", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => done({ status: res.statusCode, type: res.headers["content-type"], text }));
    });
    req.on("error", fail);
    req.end(method === "POST" ? JSON.stringify(body) : undefined);
  });
const waitFor = async (what, probe) => {
  for (let i = 0; i < 200; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`attente dépassée : ${what}`);
};

test("la porte n'ouvre qu'aux bots distants, avec leur jeton, et seulement sur /mcp", async () => {
  const grok = await server.agents.issue("CEO", "xAI · Grok", "distant");
  const local = await server.agents.issue("Claude", "", "session");
  const ok = await knock(door.port, { token: grok.token });
  assert.equal(ok.status, 200);
  assert.match(ok.type, /application\/json/, "réponse simple, transmissible par un tunnel");
  assert.ok(JSON.parse(ok.text).result.tools.some((t) => t.name === "next_turn"));
  assert.equal((await knock(door.port, { token: local.token })).status, 401, "le jeton d'un bot de cet ordinateur ne passe pas par Internet");
  assert.equal((await knock(door.port, {})).status, 401);
  assert.equal((await knock(door.port, { token: `sab_${"0".repeat(48)}` })).status, 401);
  assert.equal((await knock(door.port, { path: `/mcp/${grok.token}` })).status, 404, "jamais de jeton dans l'adresse");
  assert.equal((await knock(door.port, { token: grok.token, headers: { Origin: "https://exemple.test" } })).status, 403);
  assert.equal((await knock(door.port, { token: grok.token, method: "GET" })).status, 405);
  for (const path of ["/", "/api/db/query", "/api/call/createBotLink", "/register", "/token", "/authorize", "/ui-login", "/.well-known/oauth-authorization-server", "/launcher/poll"]) {
    assert.equal((await knock(door.port, { path, token: grok.token })).status, 404, path);
  }
});

test("chaque bot Grok a son identité ; un nom ne passe pas du local au distant ; un nouveau jeton annule l'ancien", async () => {
  const a = await server.agents.issue("Analyste", "Grok", "distant");
  const b = await server.agents.issue("Rédacteur", "Grok", "distant");
  assert.notEqual(a.botId, b.botId);
  await assert.rejects(server.agents.issue("claude", "", "distant"), /cet ordinateur/);
  await assert.rejects(server.agents.issue("Analyste", "", "session"), /bot distant/);
  await assert.rejects(server.agents.issue("Maestro", "", "distant"), /réservé/);
  const again = await server.agents.issue("Analyste", "Grok", "distant");
  assert.equal(again.botId, a.botId);
  assert.equal((await knock(door.port, { token: a.token })).status, 401);
  assert.equal((await knock(door.port, { token: again.token })).status, 200);
  assert.equal((await knock(door.port, { token: b.token })).status, 200);
  assert.deepEqual((await server.agents.remoteBots()).map((x) => x.name).sort(), ["Analyste", "CEO", "Rédacteur"]);
});

test("les jetons d'écoute ne survivent pas à un redémarrage ; ceux des bots distants restent", async () => {
  const session = await server.agents.issue("Éphémère", "", "session");
  const remote = await server.agents.issue("Durable", "", "distant");
  const call = (token) => fetch(`${server.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", Connection: "close" }, body: JSON.stringify(rpc) }).then((r) => r.status);
  assert.equal(await call(session.token), 200);
  await server.close();
  server = await startServer({ dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0 });
  assert.equal(await call(session.token), 401);
  assert.equal(await call(remote.token), 200);
});

const script = (name, body) => {
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}\n${body}`);
  chmodSync(file, 0o755);
  return file;
};

test("Claude est lancé sans outil intégré, avec le seul salon ; son jeton ne passe jamais en argument", () => {
  const work = mkdtempSync(join(dir, "claude-"));
  const { program, args } = claudeKind("/chemin/claude").command({ dir: work, mcpUrl: "http://127.0.0.1:4517/mcp", prompt: "écoute" });
  assert.equal(program, "/chemin/claude");
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.equal(args[args.indexOf("--allowedTools") + 1], "mcp__agora-app");
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
  assert.equal(args[args.indexOf("--setting-sources") + 1], "");
  assert.doesNotMatch(args.join(" "), /bypass|dangerously|sab_/);
  assert.match(readFileSync(join(work, "mcp.json"), "utf8"), /Bearer \$\{AGORA_TOKEN\}/);
});

function sessionsWith(program, extra = {}) {
  const revoked = [];
  const sessions = new Sessions({
    dir: join(dir, "ecoutes"),
    mcpUrl: "http://127.0.0.1:1/mcp",
    kinds: { claude: { command: ({ dir: cwd }) => ({ program, args: [cwd] }) } },
    issue: async (name) => ({ botId: "x", name, token: "sab_essai" }),
    revoke: async (t) => void revoked.push(t),
    env: { PATH: process.env.PATH },
    restartDelayMs: 10,
    ...extra,
  });
  return { sessions, revoked };
}

test("écoute : démarre avec son jeton dans l'environnement, s'arrête à la demande et le jeton est retiré", async () => {
  const proof = join(dir, "preuve.json");
  const program = script("ia-qui-ecoute", `require("fs").writeFileSync(${JSON.stringify(proof)}, JSON.stringify({ jeton: process.env.AGORA_TOKEN, cle: !!process.env.ANTHROPIC_API_KEY })); setInterval(() => {}, 1000);`);
  const { sessions, revoked } = sessionsWith(program);
  await sessions.start("claude", "Claude");
  await waitFor("démarrage", () => sessions.view("claude").state === "on" && existsSync(proof));
  assert.deepEqual(JSON.parse(readFileSync(proof, "utf8")), { jeton: "sab_essai", cle: false });
  await sessions.stop("claude");
  assert.equal(sessions.view("claude").state, "off");
  assert.deepEqual(revoked, ["sab_essai"]);
  await assert.rejects(sessions.start("muse", "Muse"), /pas encore/);
});

test("écoute : arrêt après un temps sans activité, repoussé à chaque message", async () => {
  const { sessions, revoked } = sessionsWith(script("ia-patiente", "setInterval(() => {}, 1000);"), { idleMs: 250 });
  await sessions.start("claude", "Claude");
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 120));
    sessions.activity();
  }
  assert.equal(sessions.view("claude").state, "on", "l'activité repousse l'arrêt");
  await waitFor("arrêt", () => sessions.view("claude").state === "off");
  assert.match(sessions.view("claude").message, /sans activité/);
  assert.equal(revoked.length, 1);
});

test("écoute : une IA qui s'arrête est relancée un nombre limité de fois ; une erreur s'affiche sans jeton", async () => {
  const count = join(dir, "lancements");
  const quitter = sessionsWith(script("ia-qui-sort", `require("fs").appendFileSync(${JSON.stringify(count)}, "x");`));
  await quitter.sessions.start("claude", "Claude");
  await waitFor("abandon", () => quitter.sessions.view("claude").state === "error");
  assert.equal(readFileSync(count, "utf8").length, 6, "un départ et cinq reprises");
  assert.match(quitter.sessions.view("claude").message, /sans cesse/);
  assert.equal(quitter.revoked.length, 1);
  const broken = sessionsWith(script("ia-cassee", `console.error("Login expired avec sab_${"a".repeat(48)}"); process.exit(1);`));
  await broken.sessions.start("claude", "Claude");
  await waitFor("erreur", () => broken.sessions.view("claude").state === "error");
  assert.equal(broken.sessions.view("claude").message, "Login expired avec …");
  assert.equal(readableError("a\nb\n\n"), "b");
});

test("tunnel : l'adresse est lue dans la sortie de l'outil, qui ne vise que la porte", async () => {
  const seen = join(dir, "arguments.json");
  script("cloudflared", `require("fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2))); console.error("INF Requesting new quick Tunnel on https://api.trycloudflare.com..."); console.error("INF |  https://deux-mots-au-hasard.trycloudflare.com  |"); setInterval(() => {}, 1000);`);
  const binary = findProgram("cloudflared", dir);
  assert.equal(binary, join(dir, "cloudflared"));
  assert.equal(findProgram("introuvable-ici", dir), null);
  const tunnel = await startTunnel(binary, 5555, { env: { PATH: process.env.PATH } });
  assert.equal(tunnel.url, "https://deux-mots-au-hasard.trycloudflare.com");
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), ["tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:5555"]);
  tunnel.close();
  await assert.rejects(startTunnel(script("tunnel-muet", "setInterval(() => {}, 1000);"), 1, { timeoutMs: 150, env: {} }), /à temps/);
  await assert.rejects(startTunnel(script("tunnel-qui-tombe", "process.exit(1);"), 1, { env: {} }), /arrêté/);
});
