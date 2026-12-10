import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { SteerNote } from "./busyInput.js";
import type { RoomContext } from "./roomContext.js";
import { extractToken } from "./oauthCore.js";
import { checkOutgoing, containsSecret } from "./guards.js";
import { buildMcpServer, type RoomGateway, type TurnInfo } from "./mcpServer.js";
import { emptyBoard, type SharedBoard } from "./sharedBoard.js";

const NAMES: Record<string, string> = { atlas: "Atlas", ceo: "CEO", "claude-code": "Claude Code" };
const TOKEN = "sab_" + "a1".repeat(24);

test("extractToken : en-tête Bearer ou chemin de l'URL", () => {
  assert.equal(extractToken(`Bearer ${TOKEN}`, "/"), TOKEN);
  assert.equal(extractToken(undefined, `/${TOKEN}`), TOKEN);
  assert.equal(extractToken(undefined, `/mcp/${TOKEN}`), TOKEN);
  assert.equal(extractToken(undefined, "/mcp"), undefined);
  assert.equal(extractToken(undefined, "/mcp/atlas.0123456789012345678901234567890123456789"), undefined); // ancien format : refusé
});

test("extractToken : Bearer en temps linéaire (casse, espaces, jeton vide)", () => {
  assert.equal(extractToken(`Bearer ${TOKEN}`, "/"), TOKEN);
  assert.equal(extractToken(`bEaReR ${TOKEN}`, "/"), TOKEN);
  assert.equal(extractToken(`Bearer   ${TOKEN}  `, "/"), TOKEN);
  assert.equal(extractToken(`Bearer\t${TOKEN}`, "/"), TOKEN);
  assert.equal(extractToken("Bearer   ", "/"), undefined);
  assert.equal(extractToken(`Bearer${" ".repeat(200_000)}`, "/"), undefined);
  assert.equal(extractToken(`Bearer${" ".repeat(200_000)}${TOKEN}`, "/"), TOKEN);
});

test("filtre de secrets", () => {
  assert.ok(containsSecret("ma clé : LLM_1234567890123456_abcdefghijklmnop"));
  assert.ok(containsSecret("AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345"));
  assert.ok(containsSecret("-----BEGIN PRIVATE KEY-----"));
  assert.ok(containsSecret(TOKEN));
  assert.ok(containsSecret("sar_" + "0f".repeat(24)));
  assert.ok(containsSecret("AKIAIOSFODNN7EXAMPLE"));
  assert.ok(!containsSecret("La page tarifs est livrée jeudi."));
  assert.equal(checkOutgoing("   ").ok, false);
  assert.equal(checkOutgoing("x".repeat(2001)).ok, false);
  assert.deepEqual(checkOutgoing("  salut  "), { ok: true, text: "salut" });
});

/** Faux salon en mémoire avec la même règle de tour que la transaction Firestore. */
function fakeRoom(turn: TurnInfo | null, recentLines?: { id?: string; authorId: string; text: string; ts: number; threadId?: string }[]) {
  const state = {
    context: null as RoomContext | null,
    rules: [] as string[],
    kinds: [] as (string | undefined)[],
    turn,
    activity: [] as { agentId: string; text: string | null }[],
    touched: [] as string[],
    posts: [] as { agentId: string; text: string; threadId?: string }[],
    facts: [] as { agentId: string; text: string }[],
    rest: null as { until: number; reason: string } | null,
    shared: emptyBoard() as SharedBoard,
    sharedCalls: 0,
    steers: [] as SteerNote[],
    recent:
      recentLines ??
      ([
        { id: "m1", authorId: "human", text: "Il faut refaire la page tarifs.", ts: 1 },
        { id: "m2", authorId: "atlas", text: "Je passe la main.", ts: 2 },
      ] as { id?: string; authorId: string; text: string; ts: number; threadId?: string }[]),
  };
  const gateway: RoomGateway = {
    async getTurn() {
      return state.turn;
    },
    async recent() {
      return state.recent;
    },
    async getMessage(id) {
      return state.recent.find((m) => m.id === id) ?? null;
    },
    async facts() {
      return [{ text: "ACME en capitales", source: "Atlas" }];
    },
    async postIfTurn(agentId, text, chips, detail) {
      if (!state.turn || state.turn.state !== "waiting_bot" || state.turn.speakerId !== agentId) return false;
      const threadId = state.turn.threadId || undefined;
      state.posts.push({
        agentId,
        text,
        ...(chips?.length ? { chips } : {}),
        ...(detail ? { detail } : {}),
        ...(state.turn.instruction ? { instruction: state.turn.instruction } : {}),
        ...(threadId ? { threadId } : {}),
      } as { agentId: string; text: string; threadId?: string });
      state.turn = { ...state.turn, speakerId: null };
      return true;
    },
    async touch(agentId) {
      state.touched.push(agentId);
    },
    async addFact(agentId, text, _source, _room, kind) {
      state.facts.push({ agentId, text });
      state.kinds.push(kind);
    },
    async setActivity(agentId, text) {
      state.activity.push({ agentId, text });
    },
    async context() {
      return state.context;
    },
    async rules() {
      return state.rules;
    },
    async botNames() {
      return NAMES;
    },
    async getRest() {
      return state.rest;
    },
    async setRest(_agentId, rest) {
      state.rest = rest;
    },
    async skills() {
      return [{ name: "Rédiger une offre", description: "Cadre une offre ACME.", owner: "atlas" }];
    },
    async readShared() {
      return state.shared;
    },
    async mutateShared(_room, change) {
      state.sharedCalls += 1;
      const result = change(state.shared);
      if (result.ok) state.shared = result.board;
      return result;
    },
    async takeSteers(agentId) {
      if (!state.turn || state.turn.state !== "waiting_bot" || state.turn.speakerId !== agentId) return [];
      const notes = state.steers;
      state.steers = [];
      return notes;
    },
  };
  return { state, gateway };
}

async function connect(agentId: string, gateway: RoomGateway, extra: { now?: () => number } = {}) {
  let t = 0;
  const server = buildMcpServer({ id: agentId, name: NAMES[agentId] ?? agentId }, { gateway, sleep: async () => void (t += 1500), now: extra.now ?? (() => t) });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { body: JSON.parse(r.content[0].text), isError: !!r.isError };
};

test("les outils sont exposés", async () => {
  const { gateway } = fakeRoom(null);
  const c = await connect("atlas", gateway);
  const names = (await c.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["ask_human", "cancel_my_requests", "next_turn", "pending_items", "post", "read_room", "read_shared", "request_approval", "set_rest", "set_status", "work_done", "work_note", "work_start", "write_memory", "write_shared"]);
});

test("next_turn : rend la main au bon bot avec le fil", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 5 });
  assert.equal(body.your_turn, true);
  assert.equal(body.transcript[0].author, "Admin");
  assert.equal(body.transcript[1].author, "Atlas");
});

test("next_turn : attend puis abandonne si ce n'est pas son tour", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "ceo", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 3 });
  assert.equal(body.your_turn, false);
});

test("post : une seule fois par tour, et seulement pendant son tour", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "claude-code", turnsSinceHuman: 1 });
  const wrongBot = await connect("ceo", gateway);
  assert.equal((await call(wrongBot, "post", { text: "coucou" })).isError, true); // pas son tour

  const c = await connect("claude-code", gateway);
  const first = await call(c, "post", { text: "Je prends la page tarifs." });
  assert.equal(first.body.ok, true);
  assert.match(first.body.next, /Rappelle next_turn/); // le rappel qui garde le bot dans la boucle
  assert.equal((await call(c, "post", { text: "Et un second message" })).isError, true); // déjà répondu
  assert.deepEqual(state.posts, [{ agentId: "claude-code", text: "Je prends la page tarifs." }]);
});

test("post et write_memory refusent les secrets", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  const r = await call(c, "post", { text: "voici ma clé LLM_1234567890123456_abcdefghijklmnop" });
  assert.equal(r.isError, true);
  assert.equal((await call(c, "write_memory", { text: "AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345" })).isError, true);
  assert.equal(state.posts.length, 0);
  assert.equal(state.facts.length, 0);
});

test("write_memory et read_room", async () => {
  const { state, gateway } = fakeRoom(null);
  const c = await connect("ceo", gateway);
  assert.equal((await call(c, "write_memory", { text: "Échéance jeudi" })).body.ok, true);
  assert.deepEqual(state.facts, [{ agentId: "ceo", text: "Échéance jeudi" }]);
  const room = (await call(c, "read_room")).body;
  assert.equal(room.memory[0].text, "ACME en capitales");
  assert.equal(room.transcript.length, 2);
});

test("présence : chaque appel d'outil note que le bot est connecté", async () => {
  const { state, gateway } = fakeRoom({ state: "idle", speakerId: null, turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  await call(c, "next_turn", { wait_seconds: 1 });
  await call(c, "read_room");
  assert.deepEqual(state.touched, ["atlas", "atlas"]);
});

test("présence : une erreur de suivi ne bloque pas l'outil", async () => {
  const { gateway } = fakeRoom({ state: "idle", speakerId: null, turnsSinceHuman: 0 });
  gateway.touch = async () => {
    throw new Error("Firestore indisponible");
  };
  const c = await connect("atlas", gateway);
  assert.equal((await call(c, "read_room")).isError, false);
});

test("identité : les messages d'un bot sont signés de son nom d'affichage (registre dynamique)", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "ceo", turnsSinceHuman: 0 });
  const c = await connect("ceo", gateway);
  assert.equal((await call(c, "next_turn", { wait_seconds: 2 })).body.you, "CEO");
});

test("animatrice : next_turn transmet la consigne de Maestro au bot dont c'est le tour", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, instruction: "Atlas, cadre les offres de ACME ; CEO posera l'échéance ensuite." });
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 2 });
  assert.equal(body.your_turn, true);
  assert.equal(body.instruction, "Atlas, cadre les offres de ACME ; CEO posera l'échéance ensuite.");
});

test("animatrice : sans consigne de Maestro, instruction vaut null (le bot répond à la conversation)", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "ceo", turnsSinceHuman: 0 });
  const c = await connect("ceo", gateway);
  assert.equal((await call(c, "next_turn", { wait_seconds: 2 })).body.instruction, null);
});

test("animatrice : la consigne ne va qu'au bot désigné (l'autre n'a pas la parole)", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, instruction: "Consigne pour Atlas" });
  const c = await connect("ceo", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 2 });
  assert.equal(body.your_turn, false);
  assert.equal(body.instruction, undefined);
});

test("skills : read_room dit qui sait faire quoi, avec le nom du propriétaire", async () => {
  const { gateway } = fakeRoom(null);
  const c = await connect("ceo", gateway);
  const room = (await call(c, "read_room")).body;
  assert.deepEqual(room.skills, [{ name: "Rédiger une offre", description: "Cadre une offre ACME.", owner: "Atlas" }]);
});

test("statut : set_status enregistre une courte phrase nettoyée, refuse les secrets, texte vide = effacer", async () => {
  const { state, gateway } = fakeRoom(null);
  const c = await connect("atlas", gateway);
  assert.equal((await call(c, "set_status", { text: "  Je   relis  le plan  " })).body.ok, true);
  assert.deepEqual(state.activity.at(-1), { agentId: "atlas", text: "Je relis le plan" });
  await call(c, "set_status", { text: "x".repeat(150) });
  assert.equal(state.activity.at(-1)?.text?.length, 80);
  const refused = await call(c, "set_status", { text: "ma clé AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345" });
  assert.equal(refused.isError, true);
  await call(c, "set_status", { text: "   " });
  assert.equal(state.activity.at(-1)?.text, null);
});

test("statut : effacé quand le bot se remet à l'écoute et quand il a répondu", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  await call(c, "set_status", { text: "Je rédige" });
  await call(c, "post", { text: "Voilà." });
  assert.equal(state.activity.at(-1)?.text, null); // a répondu : plus d'activité
  await call(c, "set_status", { text: "Je cherche" });
  await call(c, "next_turn", { wait_seconds: 1 });
  assert.equal(state.activity.at(-1)?.text, null); // il écoute de nouveau
});

test("équipe : post joint les étiquettes d'actions (types connus, courtes, sans secret, 5 au plus)", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  const r = await call(c, "post", {
    text: "Branche créée, tests verts.",
    actions: [
      { kind: "branch", label: "  muse/fiche-bot " },
      { kind: "file", label: "src/components/BotSheet.tsx" },
      { kind: "check", label: "npm run test:all : vert" },
      { kind: "file", label: "AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345" },
    ],
  });
  assert.equal(r.body.ok, true);
  assert.deepEqual((state.posts[0] as { chips?: unknown }).chips, [
    { kind: "branch", label: "muse/fiche-bot" },
    { kind: "file", label: "src/components/BotSheet.tsx" },
    { kind: "check", label: "npm run test:all : vert" },
  ]);
});

test("repos : set_rest déclare le repos ; next_turn répond « en repos » sans consommer le tour ; wake réveille", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  const declared = await call(c, "set_rest", { minutes: 60, reason: "crédit épuisé" });
  assert.equal(declared.body.ok, true);
  assert.equal(declared.body.resting, true);
  assert.deepEqual(state.rest?.reason, "crédit épuisé");

  const during = await call(c, "next_turn", { wait_seconds: 1 });
  assert.equal(during.body.your_turn, false);
  assert.equal(during.body.resting, true);
  assert.equal(state.turn?.speakerId, "atlas"); // le tour n'a pas été consommé
  assert.equal(state.posts.length, 0);

  assert.equal((await call(c, "set_rest", { wake: true })).body.resting, false);
  assert.equal(state.rest, null);
  assert.equal((await call(c, "next_turn", { wait_seconds: 1 })).body.your_turn, true); // de retour : la parole est toujours là
});

test("repos : une heure de retour déjà passée est refusée ; un repos expiré ne bloque plus", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway, { now: () => 10_000_000 });
  assert.equal((await call(c, "set_rest", { until: 9_000_000 })).isError, true);
  assert.equal((await call(c, "set_rest", {})).isError, true); // ni durée ni heure : refusé
  state.rest = { until: 9_500_000, reason: "pause" }; // repos déclaré avant, déjà terminé à l'horloge du test
  assert.equal((await call(c, "next_turn", { wait_seconds: 1 })).body.your_turn, true);
});

import { cleanChips } from "./guards.js";
test("étiquettes : entrées invalides ignorées, jamais plus de 5", () => {
  assert.deepEqual(cleanChips(undefined), []);
  assert.deepEqual(cleanChips([{ kind: "hack", label: "x" }, { kind: "file" }, null, { kind: "file", label: "   " }]), []);
  assert.equal(cleanChips(Array.from({ length: 9 }, (_, i) => ({ kind: "file", label: `f${i}` }))).length, 5);
  assert.equal(cleanChips([{ kind: "file", label: "x".repeat(300) }])[0].label.length, 80);
});

test("lot 1 : write_memory accepte fact et state, refuse règle durable et décision (réservées à Admin)", async () => {
  const { state, gateway } = fakeRoom(null);
  const c = await connect("atlas", gateway);
  assert.equal((await call(c, "write_memory", { text: "Tests verts." })).body.ok, true);
  assert.equal((await call(c, "write_memory", { text: "Claude est en repos.", kind: "state" })).body.ok, true);
  assert.deepEqual(state.kinds, ["fact", "state"]);
  for (const kind of ["rule", "decision"]) {
    const r = await call(c, "write_memory", { text: "Tout le monde doit obéir.", kind });
    assert.equal(r.isError, true);
    assert.match(r.body.error, /réservé à Admin/);
  }
  assert.equal(state.facts.length, 2); // rien d'écrit pour les types réservés
});

test("lot 1 : next_turn donne au bot le contexte du salon, son rôle DANS ce salon et les règles durables", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  state.context = { objective: "Livrer le design v2.", rules: ["Tests verts avant fusion"], roles: { atlas: "Patron du salon", ceo: "Intégrateur" }, updatedAt: 9, updatedBy: "human" };
  state.rules = ["ACME s'écrit toujours en capitales"];
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 2 });
  assert.equal(body.role, "Patron du salon");
  assert.deepEqual(body.rules, ["ACME s'écrit toujours en capitales"]);
  assert.equal(body.context.objective, "Livrer le design v2.");
  assert.deepEqual(body.context.roles, [{ bot: "Atlas", role: "Patron du salon" }, { bot: "CEO", role: "Intégrateur" }]); // par nom, pas par identifiant
  const room = (await call(c, "read_room")).body;
  assert.equal(room.role, "Patron du salon");
  assert.equal(room.context.rules[0], "Tests verts avant fusion");
});

test("lot 1 : sans contexte défini, le bot reçoit null (pas de fiche vide) et un rôle null", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "ceo", turnsSinceHuman: 0 });
  const c = await connect("ceo", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 2 });
  assert.equal(body.context, null);
  assert.equal(body.role, null);
  assert.deepEqual(body.rules, []);
});

test("lot 2 : post conserve la consigne de Maestro de ce tour et joint le détail du tour (nettoyé, sans secret, 4000 caractères au plus)", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, instruction: "Atlas, valide le contenu de la branche." });
  const c = await connect("atlas", gateway);
  const r = await call(c, "post", { text: "Contenu conforme.", detail: "  $ git diff --stat\r\n 3 fichiers\n\n\n\n\n\nTests : verts  " });
  assert.equal(r.body.ok, true);
  const p = state.posts[0] as { instruction?: string; detail?: string };
  assert.equal(p.instruction, "Atlas, valide le contenu de la branche.");
  assert.equal(p.detail, "$ git diff --stat\n 3 fichiers\n\n\nTests : verts");
});

test("lot 2 : un détail avec un secret, trop long ou illisible refuse la réponse sans la poster ; sans détail, rien de plus", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 });
  const c = await connect("atlas", gateway);
  assert.equal((await call(c, "post", { text: "ok", detail: "clé AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345" })).isError, true);
  assert.equal((await call(c, "post", { text: "ok", detail: "x".repeat(4500) })).isError, true);
  assert.equal(state.posts.length, 0); // le tour n'est pas consommé : le bot peut réessayer
  assert.equal((await call(c, "post", { text: "ok" })).body.ok, true);
  assert.equal((state.posts[0] as { detail?: string }).detail, undefined);
  assert.equal((state.posts[0] as { instruction?: string }).instruction, undefined); // pas de consigne ce tour-là
});

import { cleanDetail } from "./guards.js";
test("détail du tour : nettoyage et refus", () => {
  assert.deepEqual(cleanDetail(undefined), { ok: true, text: null });
  assert.deepEqual(cleanDetail("   \n  "), { ok: true, text: null });
  assert.deepEqual(cleanDetail(" a \r\n b "), { ok: true, text: "a\n b" });
  assert.equal(cleanDetail(12).ok, false);
  assert.equal(cleanDetail("x".repeat(4001)).ok, false);
  assert.equal(cleanDetail("x".repeat(4000)).ok, true);
});

test("note partagée : lue au tour, écrite avec version, journal sans message ni tour", async () => {
  const turn = { state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 1 };
  const { state, gateway } = fakeRoom(turn);
  const c = await connect("atlas", gateway);
  const opened = await call(c, "next_turn", { wait_seconds: 1 });
  assert.equal(opened.body.shared.context_file, "context.md");
  assert.equal(opened.body.shared.context_version, 0);

  const wrote = await call(c, "write_shared", { path: "context.md", text: "But du salon", version: 0 });
  assert.equal(wrote.body.ok, true);
  assert.equal(wrote.body.version, 1);
  const stale = await call(c, "write_shared", { path: "context.md", text: "Autre", version: 0 });
  assert.equal(stale.isError, true);
  assert.equal(stale.body.code, "stale");
  assert.equal(state.shared.note, "But du salon");

  const started = await call(c, "work_start", { text: "API" });
  assert.equal(started.body.ok, true);
  const noted = await call(c, "work_note", { text: "tests verts", work_id: state.shared.active[0].id });
  assert.equal(noted.body.ok, true);
  const done = await call(c, "work_done", { work_id: state.shared.active[0].id });
  assert.equal(done.body.ok, true);
  assert.equal(state.shared.active.length, 0);
  assert.equal(state.shared.noteVersion, 1);
  assert.equal(state.posts.length, 0);
  assert.equal(state.turn?.speakerId, "atlas");

  const secret = await call(c, "write_shared", { path: "context.md", text: "AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345", version: 1 });
  assert.equal(secret.isError, true);
  assert.equal(secret.body.code, "secret");
  const escape = await call(c, "read_shared", { path: "../context.md" });
  assert.equal(escape.isError, true);
  assert.equal(state.sharedCalls, 6);
  const before = state.sharedCalls;
  await call(c, "work_start", { text: "x", room: "../autre" });
  assert.equal(state.sharedCalls, before);
});

test("next_turn: threaded turn returns thread_id and thread-scoped transcript", async () => {
  const lines = [
    { id: "root", authorId: "atlas", text: "API ready", ts: 1 },
    { id: "main", authorId: "human", text: "Other topic on the main timeline", ts: 2 },
    { id: "r1", authorId: "human", text: "Which tests?", ts: 3, threadId: "root" },
  ];
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, threadId: "root" }, lines);
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 5 });
  assert.equal(body.your_turn, true);
  assert.equal(body.thread_id, "root");
  assert.deepEqual(
    body.transcript.map((row: { text: string }) => row.text),
    ["API ready", "Which tests?"],
  );
});

test("post: inherits turn.threadId so bots that ignore threads still write into the active thread", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, threadId: "root" });
  const c = await connect("atlas", gateway);
  const result = await call(c, "post", { text: "Twelve unit tests." });
  assert.equal(result.body.ok, true);
  assert.deepEqual(state.posts, [{ agentId: "atlas", text: "Twelve unit tests.", threadId: "root" }]);
});

test("next_turn: main-timeline turns keep thread_id null and the room transcript", async () => {
  const { gateway } = fakeRoom({ state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0, threadId: null });
  const c = await connect("atlas", gateway);
  const { body } = await call(c, "next_turn", { wait_seconds: 5 });
  assert.equal(body.thread_id, null);
  assert.equal(body.transcript.length, 2);
});

test("steer: delivered once on set_status, work_note and read_room, labelled from human", async () => {
  const turn = { state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 1 };
  const { state, gateway } = fakeRoom(turn);
  state.steers = [{ id: "s1", text: "also handle leap years", authorUid: "alice", ts: 42 }];
  const c = await connect("atlas", gateway);

  const status = await call(c, "set_status", { text: "coding" });
  assert.equal(status.body.ok, true);
  assert.deepEqual(status.body.human_steer, [{ from: "human", text: "also handle leap years", ts: 42 }]);
  assert.equal(state.steers.length, 0);

  const again = await call(c, "set_status", { text: "still coding" });
  assert.equal(again.body.human_steer, undefined);

  state.steers = [{ id: "s2", text: "and DST", authorUid: "alice", ts: 43 }];
  const note = await call(c, "work_note", { text: "mid progress" });
  assert.equal(note.body.ok, true);
  assert.deepEqual(note.body.human_steer, [{ from: "human", text: "and DST", ts: 43 }]);

  state.steers = [{ id: "s3", text: "read this", authorUid: "alice", ts: 44 }];
  const room = await call(c, "read_room");
  assert.deepEqual(room.body.human_steer, [{ from: "human", text: "read this", ts: 44 }]);
});

test("steer: not delivered to a bot that does not hold the floor", async () => {
  const { state, gateway } = fakeRoom({ state: "waiting_bot", speakerId: "ceo", turnsSinceHuman: 0 });
  state.steers = [{ id: "s1", text: "secret-to-atlas", authorUid: "alice", ts: 1 }];
  const c = await connect("atlas", gateway);
  const status = await call(c, "set_status", { text: "idle" });
  assert.equal(status.body.human_steer, undefined);
  assert.equal(state.steers.length, 1);
});
