// Maestro guide le branchement : la conversation, la carte, et ce qui ne peut PAS déclencher d'action.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(import.meta.url);
const { startServer, asksForAgent, parseAi } = require(join(here, "..", "dist", "app", "server.cjs"));

const dir = mkdtempSync(join(tmpdir(), "salon-guide-"));
const done = [];
let online = false;
let missing = new Set();
const guide = {
  installed: async (ai) => !missing.has(ai),
  startClaude: async (name) => {
    done.push(["claude", name]);
    if (name === "Panne") throw new Error("session impossible");
    if (online) return "already";
    online = true;
    await server.agents.issue(name, "", "session");
    return "started";
  },
  prepareGrok: async (name, role) => {
    done.push(["grok", name, role]);
    await server.agents.issue(name, role, "distant");
    return { tunnelTool: false };
  },
  openWindow: (ai) => done.push(["fenetre", ai]),
};
const options = { dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0, guide };
let server = await startServer(options);
after(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const ui = async (path, body) => {
  const res = await fetch(server.origin + path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `${server.cookieName}=${server.uiToken}`, Connection: "close" }, body: JSON.stringify(body) });
  return res.json();
};
const room = (await ui("/api/db/query", { path: "rooms" })).docs[0].id;
const messages = async () => (await ui("/api/db/query", { path: `rooms/${room}/messages`, orderBy: ["ts", "asc"] })).docs.map((d) => ({ id: d.id, ...d.data }));
let n = 0;
const waitFor = async (what, probe) => {
  for (let i = 0; i < 200; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`attente dépassée : ${what}\n${(await messages()).slice(-6).map((m) => `${m.authorId}: ${m.text}`).join("\n")}`);
};
const quiet = () => new Promise((r) => setTimeout(r, 200));
/** Écrit comme l'humain et attend la première réponse de Maestro. */
async function human(text, expected) {
  const id = `h${++n}`;
  const before = (await messages()).length;
  await ui("/api/db/write", {
    op: "set",
    path: `rooms/${room}/messages/${id}`,
    data: { authorId: "human", authorUid: "local", kind: "text", text, ts: Date.now() },
  });
  if (!expected) return quiet();
  return waitFor(`réponse à « ${text} »`, async () => (await messages()).slice(before).find((m) => m.authorId === "orchestrator" && expected.test(m.text)));
}
const pendingCard = () => waitFor("carte", async () => (await messages()).find((m) => m.kind === "proposal" && m.status === "pending"));
const decide = async (card, status, text = card.text) => {
  const before = (await messages()).length;
  await ui("/api/db/write", { op: "update", path: `rooms/${room}/messages/${card.id}`, data: { status, text } });
  return waitFor("suite de la carte", async () => (await messages()).slice(before).find((m) => m.authorId === "orchestrator" && m.kind === "text"));
};

test("la demande est reconnue sans se déclencher pour autre chose", () => {
  for (const yes of ["@Maestro ajoute un agent", "@maestro ajouter un nouvel agent", "@Maestro, branche une IA", "@Maestro connecte-moi un bot".replace("-", " "), "@Maestro nouvel agent Grok"]) assert.ok(asksForAgent(yes), yes);
  for (const no of ["ajoute un agent", "@Maestro présente-toi", "@Maestro crée une tâche pour le bot", "@Maestro que fait l'agent ?", "@Claude ajoute un agent"]) assert.ok(!asksForAgent(no), no);
  assert.deepEqual([parseAi("1"), parseAi("Claude Code"), parseAi("le grok stp"), parseAi("2."), parseAi("claude ou muse"), parseAi("4")], ["claude", "claude", "grok", "muse", null, null]);
});

test("pas à pas complet pour Claude : rien ne se passe avant la validation, puis une seule fois", async () => {
  await human("@Maestro ajoute un agent", /Quelle IA/);
  await human("1", /Quel nom/);
  await human("ok", /Valide juste en dessous/);
  const card = await pendingCard();
  assert.equal(card.text, "Mettre « Claude » (Claude Code) en ligne");
  assert.equal(card.setup, true);
  await quiet();
  assert.deepEqual(done, [], "aucune action sans validation");
  const answer = await decide(card, "validated");
  assert.match(answer.text, /écris @Claude/);
  await ui("/api/db/write", { op: "update", path: `rooms/${room}/messages/${card.id}`, data: { status: "validated" } });
  await quiet();
  assert.deepEqual(done, [["claude", "Claude"]]);
  assert.equal((await ui("/api/db/query", { path: `rooms/${room}/memory` })).docs.length, 0);
  const everything = JSON.stringify(await messages());
  assert.doesNotMatch(everything, /sab_/, "aucun jeton dans le salon");
  assert.doesNotMatch(everything, /tour terminé|aucun bot en ligne/, "l'orchestration habituelle n'a pas répondu en même temps");
});

test("Grok : nom puis rôle, fenêtre ouverte, le bot rejoint un salon à liste de participants", async () => {
  done.length = 0;
  await ui("/api/db/write", { op: "update", path: `rooms/${room}`, data: { botIds: [] } });
  await human("@Maestro ajoute un agent Grok", /Quel nom pour celui-ci/);
  await human("Analyste", /rôle de « Analyste »/);
  await human("Chiffres et marché", /Valide juste en dessous/);
  const answer = await decide(await pendingCard(), "validated");
  assert.match(answer.text, /cloudflared/);
  assert.deepEqual(done, [["grok", "Analyste", "Chiffres et marché"], ["fenetre", "grok"]]);
  assert.deepEqual((await ui("/api/db/query", { path: `rooms/${room}`, doc: true })).docs[0].data.botIds, ["analyste"]);
});

test("refus, annulation, carte modifiée, panne : aucune action, ou une explication", async () => {
  done.length = 0;
  await human("@Maestro ajoute un agent muse", /Valide juste en dessous/);
  assert.match((await decide(await pendingCard(), "rejected")).text, /je ne fais rien/);
  await human("@Maestro branche une IA", /Quelle IA/);
  await human("annuler", /Rien n'a été branché/);
  online = false;
  await human("@Maestro ajoute un agent claude", /Quel nom/);
  await human("Relecteur", /Valide juste en dessous/);
  assert.match((await decide(await pendingCard(), "validated", "Mettre « Pirate » (Claude Code) en ligne")).text, /modifiée/);
  assert.deepEqual(done, []);
  await human("@Maestro ajoute un agent claude", /Quel nom/);
  await human("Panne", /Valide juste en dessous/);
  assert.match((await decide(await pendingCard(), "validated")).text, /Je n'y arrive pas : session impossible/);
  missing = new Set(["claude"]);
  await human("@Maestro ajoute un agent claude", /ne trouve pas Claude Code/);
  missing = new Set();
});

test("changer de sujet met le branchement de côté, et le message suit son cours normal", async () => {
  await human("@Maestro ajoute un agent", /Quelle IA/);
  await human("@Claude peux-tu relire le plan", /mis de côté/);
  await waitFor("orchestration", async () => (await messages()).some((m) => /hors ligne|tour terminé|aucun bot/.test(m.text)));
});

test("un bot ne peut pas lancer le guide, et une demande survit à un redémarrage", async () => {
  done.length = 0;
  const before = (await messages()).length;
  await server.db.doc(`rooms/${room}/messages/robot`).set({ authorId: "claude", kind: "text", text: "@Maestro ajoute un agent", ts: Date.now() });
  await quiet();
  assert.ok(!(await messages()).slice(before).some((m) => /Quelle IA/.test(m.text)));
  online = false;
  await human("@Maestro ajoute un agent claude", /Quel nom/);
  await human("Reprise", /Valide juste en dessous/);
  const card = await pendingCard();
  await server.close();
  server = await startServer(options);
  await decide(card, "validated");
  assert.deepEqual(done, [["claude", "Reprise"]]);
});
