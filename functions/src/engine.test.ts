import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlanTask } from "./plan.js";
import type { RoomContext } from "./roomContext.js";
import { relayInstruction, BOT_TIMEOUT_MS, ORCHESTRATOR_STUCK_MS, Engine, IDLE_TURN, MAX_TURNS_WITHOUT_HUMAN, PRESENCE_WINDOW_MS, type Brain, type BrainDecision, type BrainInput, type BotInfo, type Msg, type RoomPort, type Turn } from "./engine.js";

const NOW = 10_000_000;

/** Salon en mémoire : mêmes garanties que la transaction Firestore (mise à jour conditionnelle du tour). */
function fakePort(bots: BotInfo[]) {
  const state = { context: null as RoomContext | null, sharedNote: "", rules: [] as string[], turn: { ...IDLE_TURN } as Turn, tasks: [] as PlanTask[], msgs: [] as Msg[], facts: [] as { text: string; source: string }[], bots, seq: 0 };
  const add = (authorId: string, text: string, kind = "text", threadId?: string): Msg => {
    const m: Msg = { id: `m${++state.seq}`, authorId, kind, text, ts: NOW + state.seq, ...(threadId ? { threadId } : {}) };
    state.msgs.push(m);
    return m;
  };
  const port: RoomPort = {
    async update(fn) {
      const patch = fn(state.turn);
      if (!patch) return null;
      state.turn = { ...state.turn, ...patch };
      return state.turn;
    },
    async turn() {
      return state.turn;
    },
    async messages() {
      return state.msgs;
    },
    async message(id) {
      return state.msgs.find((m) => m.id === id) ?? null;
    },
    async bots() {
      return state.bots;
    },
    async post(m) {
      const threadId = m.threadId || state.turn.threadId || undefined;
      state.msgs.push({ id: `m${++state.seq}`, authorId: "orchestrator", kind: m.kind, text: m.text, ts: NOW + state.seq, ...(threadId ? { threadId } : {}) });
      if (m.status) (state.msgs[state.msgs.length - 1] as Msg & { status?: string }).status = m.status;
    },
    async postHuman(m) {
      const threadId = m.threadId || state.turn.threadId || undefined;
      state.msgs.push({
        id: m.id,
        authorId: "human",
        kind: "text",
        text: m.text,
        ts: m.ts ?? NOW + ++state.seq,
        ...(typeof m.queuedAt === "number" ? { queuedAt: m.queuedAt } : {}),
        ...(m.targets?.length ? { targets: m.targets } : {}),
        ...(threadId ? { threadId } : {}),
        authorUid: m.authorUid,
      } as Msg & { authorUid?: string; queuedAt?: number });
    },
    async addFact(f) {
      state.facts.push(f);
    },
    async context() {
      return state.context;
    },
    async sharedNote() {
      return state.sharedNote;
    },
    async rules() {
      return state.rules;
    },
    async tasks() {
      return state.tasks;
    },
    async saveTasks(ops) {
      for (const t of ops.create) state.tasks.push({ ...t, id: `t${state.tasks.length + 1}`, updatedAt: NOW });
      for (const u of ops.update) state.tasks = state.tasks.map((t) => (t.id === u.id ? { ...t, ...u.patch } : t));
    },
  };
  return { state, port, add };
}

const bot = (id: string, name: string, online = true): BotInfo => ({ id, name, role: `${name} rôle`, lastSeen: online ? NOW - 1000 : NOW - 10 * PRESENCE_WINDOW_MS });

/** Cerveau scripté : une réponse par appel, dans l'ordre ; une Error en file simule une panne de l'IA. */
function scripted(steps: (BrainDecision | Error)[]) {
  const calls: BrainInput[] = [];
  let i = 0;
  const brain: Brain = {
    async decide(input) {
      calls.push(input);
      const step = steps[Math.min(i++, steps.length - 1)];
      if (step instanceof Error) throw step;
      return step;
    },
  };
  return { brain, calls };
}

function setup(bots: BotInfo[], steps: (BrainDecision | Error)[] | null) {
  const room = fakePort(bots);
  const s = steps ? scripted(steps) : null;
  const engine = new Engine(room.port, s?.brain ?? null, () => NOW);
  /** Un message de l'humain, puis les réponses des bots tant que la parole leur est donnée (comme le serveur MCP). */
  const converse = async (text: string, replies: Record<string, string> = {}) => {
    await engine.onHuman(room.add("human", text));
    for (let guard = 0; guard < 12; guard++) {
      const { state, speakerId } = room.state.turn;
      if (state !== "waiting_bot" || !speakerId || speakerId === "orchestrator") break;
      const m = room.add(speakerId, replies[speakerId] ?? `réponse de ${speakerId}`);
      room.state.turn = { ...room.state.turn, speakerId: null }; // ce que fait postIfTurn
      await engine.onBotReply(m);
    }
  };
  const notes = () => room.state.msgs.filter((m) => m.authorId === "orchestrator" && m.kind === "system").map((m) => m.text);
  const spoken = () => room.state.msgs.filter((m) => m.kind === "text" && m.authorId !== "human" && m.authorId !== "orchestrator").map((m) => m.authorId);
  return { ...room, engine, calls: s?.calls ?? [], converse, notes, spoken };
}

const two = () => [bot("atlas", "Atlas"), bot("ceo", "CEO")];

test("annonce chaque passage de parole avec la raison de l'IA, puis rend la main", async () => {
  const t = setup(two(), [{ next: "atlas", reason: "c'est son domaine" }, { next: "ceo", reason: "il suit le planning" }, { next: null }, { next: null, summary: "Plan validé." }]);
  await t.converse("lance le plan");
  assert.deepEqual(t.spoken(), ["atlas", "ceo"]);
  assert.ok(t.notes().includes("Maestro · la parole passe à Atlas — c'est son domaine"));
  assert.ok(t.notes().includes("Maestro · la parole passe à CEO — il suit le planning"));
  assert.equal(t.state.turn.state, "waiting_human");
  assert.equal(t.state.turn.speakerId, null);
});

test("synthèse en fin de session : annoncée, déposée en mémoire, une carte par proposition (en attente)", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: "ceo" }, { next: null }, { next: null, summary: "Plan posé.", proposals: ["Publier jeudi", "Devis à CEO"] }]);
  await t.converse("go");
  assert.ok(t.notes().includes("Maestro · Synthèse : Plan posé."));
  assert.deepEqual(t.state.facts, [{ text: "Synthèse : Plan posé.", source: "Maestro", kind: "state" }]);
  const cards = t.state.msgs.filter((m) => m.kind === "proposal");
  assert.deepEqual(cards.map((c) => [c.authorId, c.text, (c as Msg & { status?: string }).status]), [["orchestrator", "Publier jeudi", "pending"], ["orchestrator", "Devis à CEO", "pending"]]);
});

test("un seul tour : simple « tour terminé », pas d'appel l'IA de synthèse", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: null, reason: "sujet traité" }]);
  await t.converse("une question");
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.ok(t.notes().some((n) => n.startsWith("Maestro · tour terminé (sujet traité)")));
  assert.deepEqual(t.calls.map((c) => c.mode), ["route", "route"]);
});

test("une @mention l'emporte sur l'IA, sans animation inutile", async () => {
  const t = setup(two(), [{ next: null, reason: "traité" }]);
  await t.converse("@CEO qu'en penses-tu ?");
  assert.deepEqual(t.spoken(), ["ceo"]);
  assert.ok(t.notes().includes("Maestro · la parole passe à CEO — mentionné par Admin"));
  assert.equal(t.calls.length, 1); // le seul appel l'IA est celui d'après la réponse : le premier tour n'en a pas eu besoin
  assert.ok(!t.state.msgs.some((m) => m.authorId === "orchestrator" && m.kind === "text")); // pas de message d'animatrice
});

test("une @mention écrite par un bot ne lui fait pas passer la parole : sans IA, la main revient à l'humain", async () => {
  const t = setup(two(), null);
  await t.converse("@Atlas tu relis le correctif ?", { atlas: "C'est bon. @CEO, tu vérifies aussi ?" });
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.ok(t.notes().includes("Maestro · tour terminé, la main est à Admin."));
  assert.equal(t.state.turn.state, "waiting_human");
  assert.equal(t.state.turn.speakerId, null);
});

test("5 tours sans humain : synthèse, jamais un 6e tour", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: "ceo" }, { next: "atlas" }, { next: "ceo" }, { next: "atlas" }, { next: null, summary: "Cinq tours faits." }]);
  await t.converse("boucle");
  assert.equal(t.spoken().length, MAX_TURNS_WITHOUT_HUMAN);
  assert.ok(t.notes().includes("Maestro · Synthèse : Cinq tours faits."));
  assert.equal(t.state.turn.state, "waiting_human");
});

test("au plafond sans synthèse de l'IA : message clair, la main revient à l'humain", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: "ceo" }, { next: "atlas" }, { next: "ceo" }, { next: "atlas" }, new Error("panne")]);
  await t.converse("boucle");
  assert.ok(t.notes().includes(`Maestro · ${MAX_TURNS_WITHOUT_HUMAN} tours sans humain : je m'arrête et j'attends ta réponse.`));
});

test("panne de l'IA : annoncée UNE fois avec sa cause, puis mode simple (bot par défaut)", async () => {
  const t = setup(two(), [new Error("l'IA a répondu 401")]);
  await t.converse("test");
  const errors = t.notes().filter((n) => n.includes("IA en erreur"));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /IA a répondu 401/);
  assert.deepEqual(t.spoken(), ["atlas"]); // choix par défaut
  assert.ok(t.notes().some((n) => n.includes("choix par défaut (mode simple)")));
});

test("la panne est réannoncée à la demande suivante", async () => {
  const t = setup(two(), [new Error("panne 1")]);
  await t.converse("un");
  await t.converse("deux");
  assert.equal(t.notes().filter((n) => n.includes("IA en erreur")).length, 2);
});

test("l'IA ne désigne personne au départ : le dit, puis le premier bot en ligne parle", async () => {
  const t = setup(two(), [{ next: null, reason: "rien à faire" }]);
  await t.converse("hop");
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.ok(t.notes().some((n) => n.includes("l'IA n'a désigné personne : rien à faire")));
});

test("un bot inconnu désigné par l'IA ne fait pas planter Maestro", async () => {
  const t = setup(two(), [{ next: "pirate", say: "Pirate, à toi." }]);
  await t.converse("hop");
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.ok(!t.state.msgs.some((m) => m.text === "Pirate, à toi."));
});

test("un message d'animatrice est posté comme VRAIE auteure et devient la consigne du bot", async () => {
  const t = setup(two(), [{ next: "atlas", say: "Atlas, cadre les offres de ACME ; CEO fixera l'échéance." }]);
  await t.engine.onHuman(t.add("human", "prépare le webinaire"));
  const said = t.state.msgs.find((m) => m.authorId === "orchestrator" && m.kind === "text");
  assert.equal(said?.text, "Atlas, cadre les offres de ACME ; CEO fixera l'échéance.");
  assert.equal(t.state.turn.speakerId, "atlas");
  assert.equal(t.state.turn.instruction, "Atlas, cadre les offres de ACME ; CEO fixera l'échéance.");
});

test("sans message de l'IA : pastille d'information et AUCUNE consigne ; la consigne est effacée en fin de session", async () => {
  const t = setup(two(), [{ next: "atlas", reason: "ok" }]);
  await t.engine.onHuman(t.add("human", "salut"));
  assert.equal(t.state.turn.instruction, null);
  await t.converse("autre");
  assert.equal(t.state.turn.instruction, null);
});

test("aucun bot en ligne : un seul message clair, aucun appel l'IA", async () => {
  const t = setup([bot("atlas", "Atlas", false), bot("ceo", "CEO", false)], [{ next: "atlas" }]);
  await t.converse("quelqu'un ?");
  assert.equal(t.calls.length, 0);
  assert.ok(t.notes().some((n) => n.includes("aucun bot en ligne")));
  assert.equal(t.state.turn.state, "waiting_human");
});

test("un seul bot en ligne parle sans solliciter l'IA pour le routage initial", async () => {
  const t = setup([bot("atlas", "Atlas"), bot("ceo", "CEO", false)], [{ next: null }]);
  await t.converse("seul ?");
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.equal(t.calls.length, 0);
  assert.ok(t.notes().some((n) => n.includes("seul bot en ligne")));
});

test("@mention d'un bot hors ligne : le dit tout de suite, sans attendre", async () => {
  const t = setup([bot("atlas", "Atlas"), bot("ceo", "CEO", false)], [{ next: null }]);
  await t.converse("@CEO es-tu là ?");
  assert.deepEqual(t.spoken(), []);
  assert.ok(t.notes().some((n) => n.startsWith("Maestro · CEO est hors ligne")));
  assert.equal(t.state.turn.state, "waiting_human");
});

test("l'IA reçoit seulement les bots EN LIGNE pour le routage, tous pour la synthèse, et seulement la session en cours", async () => {
  const t = setup([bot("atlas", "Atlas"), bot("ceo", "CEO"), bot("zed", "Zed", false)], [{ next: "atlas" }, { next: "ceo" }, { next: null }, { next: null, summary: "ok" }]);
  t.add("human", "vieille question");
  t.add("atlas", "vieille réponse");
  t.add("orchestrator", "Maestro · note", "system");
  await t.converse("nouvelle question");
  const route = t.calls[0];
  assert.deepEqual(route.agents.map((a) => a.id), ["atlas", "ceo"]);
  assert.deepEqual(route.messages, [{ author: "Admin", text: "nouvelle question" }]);
  const summarize = t.calls.find((c) => c.mode === "summarize")!;
  assert.deepEqual(summarize.agents.map((a) => a.id), ["atlas", "ceo", "zed"]);
  assert.ok(summarize.messages.every((m) => !m.text.startsWith("Maestro ·")));
});

test("un bot qui ne répond pas, seul en ligne : le chien de garde le signale et rend la main", async () => {
  const room = fakePort([bot("atlas", "Atlas")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "test"));
  assert.equal(room.state.turn.speakerId, "atlas");
  now += BOT_TIMEOUT_MS - 1;
  assert.equal(await engine.checkTimeout(), false);
  now += 2;
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.state, "waiting_human");
  assert.ok(room.state.msgs.some((m) => m.text === "Maestro · Atlas n'a pas répondu (est-il connecté ?). La main est à Admin."));
  assert.equal(await engine.checkTimeout(), false); // rien à refaire
});

test("Maestro bloquée en réflexion trop longtemps : la main est rendue avec un message honnête", async () => {
  const room = fakePort(two());
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  room.state.turn = { ...IDLE_TURN, state: "waiting_bot", speakerId: "orchestrator", epoch: 3, since: now };
  now += ORCHESTRATOR_STUCK_MS + 1;
  assert.equal(await engine.checkTimeout(), true);
  assert.ok(room.state.msgs.some((m) => m.text.includes("tour interrompu (un incident")));
  assert.equal(room.state.turn.epoch, 4);
});

test("livraison en double d'un événement : l'étape n'est jouée qu'une fois", async () => {
  const t = setup(two(), [{ next: "atlas", say: "Atlas, vas-y." }, { next: null }]);
  const human = t.add("human", "salut");
  await Promise.all([t.engine.onHuman(human), t.engine.onHuman(human)]);
  assert.equal(t.state.msgs.filter((m) => m.authorId === "orchestrator").length, 1);
  assert.equal(t.state.turn.epoch, 1);

  const reply = t.add("atlas", "réponse");
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(reply);
  const turns = t.state.turn.turnsSinceHuman;
  await t.engine.onBotReply(reply);
  assert.equal(t.state.turn.turnsSinceHuman, turns);
});

test("réponse tardive d'un bot qui n'avait plus la parole : ignorée", async () => {
  const t = setup(two(), [{ next: "atlas" }]);
  await t.engine.onHuman(t.add("human", "un"));
  const late = t.add("ceo", "je réponds quand même"); // CEO n'a pas la parole
  await t.engine.onBotReply(late);
  assert.equal(t.state.turn.turnsSinceHuman, 0);
  assert.equal(t.state.turn.speakerId, "atlas");
});

test("interruption pendant que l'IA réfléchit : la session périmée n'écrit plus rien", async () => {
  const room = fakePort(two());
  let release!: (d: BrainDecision) => void;
  const slow: Brain = { decide: () => new Promise<BrainDecision>((r) => (release = r)) };
  const engine = new Engine(room.port, slow, () => NOW);
  const started = engine.onHuman(room.add("human", "long"));
  while (!release) await new Promise((r) => setTimeout(r, 1));
  // Admin clique sur « Interrompre » : il augmente l'epoch et rend la main
  room.state.turn = { ...room.state.turn, state: "waiting_human", speakerId: null, epoch: room.state.turn.epoch + 1 };
  const before = room.state.msgs.length;
  release({ next: "atlas", say: "Atlas, vas-y." });
  await started;
  assert.equal(room.state.msgs.length, before); // ni message d'animatrice, ni nouveau tour
  assert.equal(room.state.turn.state, "waiting_human");
});

test("une nouvelle demande prend la main sur la précédente (epoch augmenté, ancien bot refusé)", async () => {
  const t = setup(two(), [{ next: "atlas" }]);
  await t.engine.onHuman(t.add("human", "un"));
  const first = t.state.turn.epoch;
  await t.engine.onHuman(t.add("human", "deux"));
  assert.equal(t.state.turn.epoch, first + 1);
});

import { ACTIVITY_GRACE_MS, WORK_CAP_MS, turnExpired } from "./engine.js";

test("travail long : un bot qui annonce son activité garde la parole, dans la limite du plafond", () => {
  const t = { speakerId: "atlas", since: NOW };
  const silent = bot("atlas", "Atlas");
  assert.equal(turnExpired(t, silent, NOW + BOT_TIMEOUT_MS - 1), false);
  assert.equal(turnExpired(t, silent, NOW + BOT_TIMEOUT_MS + 1), true); // muet : 90 s

  const working = (ts: number): BotInfo => ({ ...silent, activityTs: ts });
  assert.equal(turnExpired(t, working(NOW + 60_000), NOW + 200_000), false); // a donné signe de vie à 60 s : encore là à 200 s
  assert.equal(turnExpired(t, working(NOW + 60_000), NOW + 60_000 + ACTIVITY_GRACE_MS + 1), true); // plus de signe depuis 3 min
  assert.equal(turnExpired(t, working(NOW + WORK_CAP_MS), NOW + WORK_CAP_MS + 1), true); // plafond de 10 minutes
  assert.equal(turnExpired(t, working(NOW - 5_000), NOW + BOT_TIMEOUT_MS + 1), true); // activité d'un AUTRE tour : ne compte pas
});

test("chien de garde : un bot au travail n'est pas interrompu à 90 s", async () => {
  const room = fakePort([{ ...bot("atlas", "Atlas"), activityTs: 0 }, bot("ceo", "CEO")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "@Atlas fais le travail"));
  room.state.bots = room.state.bots.map((b) => (b.id === "atlas" ? { ...b, activityTs: NOW + 50_000 } : b));
  now = NOW + 120_000; // 120 s après le début, 70 s après son dernier signe de vie
  assert.equal(await engine.checkTimeout(), false);
  now = NOW + 50_000 + ACTIVITY_GRACE_MS + 1;
  assert.equal(await engine.checkTimeout(), true);
});

test("chef de projet : la synthèse met le plan à jour (création, mise à jour) et le dit dans le chat", async () => {
  const t = setup(two(), [
    { next: "atlas" },
    { next: "ceo" },
    { next: null },
    { next: null, summary: "Fiche livrée.", tasks: [{ title: "Fiche d'un bot", owner: "atlas", status: "review", branch: "muse/fiche-bot" }, { title: "Explorateur de mémoire", owner: "ceo", status: "todo", branch: null }] },
  ]);
  t.state.tasks.push({ id: "t0", title: "Fiche d'un bot", owner: "atlas", status: "doing", branch: null, updatedAt: NOW });
  await t.converse("avance");
  const summarize = t.calls.find((c) => c.mode === "summarize")!;
  assert.deepEqual(summarize.plan, [{ title: "Fiche d'un bot", owner: "atlas", status: "doing", branch: null }]); // l'IA voit le plan actuel
  assert.equal(t.state.tasks.find((x) => x.id === "t0")?.status, "review"); // mise à jour, pas de doublon
  assert.equal(t.state.tasks.find((x) => x.id === "t0")?.branch, "muse/fiche-bot");
  assert.equal(t.state.tasks.filter((x) => x.title === "Explorateur de mémoire").length, 1); // création
  assert.ok(t.notes().includes("Maestro · plan mis à jour (1 nouvelle, 1 mise à jour)."));
});

test("chef de projet : « où on en est ? » → Maestro répond avec le plan, sans solliciter l'IA ni un bot", async () => {
  const t = setup(two(), [{ next: "atlas" }]);
  t.state.tasks.push(
    { id: "a", title: "Fiche d'un bot", owner: "atlas", status: "done", branch: "muse/fiche-bot", updatedAt: NOW },
    { id: "b", title: "Explorateur de mémoire", owner: "ceo", status: "doing", branch: null, updatedAt: NOW },
  );
  await t.converse("Où on en est ?");
  assert.equal(t.calls.length, 0);
  assert.deepEqual(t.spoken(), []);
  const plan = t.state.msgs.find((m) => m.authorId === "orchestrator" && m.kind === "text")!;
  assert.match(plan.text, /Plan du projet : 2 tâches/);
  assert.match(plan.text, /En cours \(1\) :\n• Explorateur de mémoire — CEO/);
  assert.match(plan.text, /Faites \(1\) :\n• Fiche d'un bot — Atlas · muse\/fiche-bot/);
  assert.equal(t.state.turn.state, "waiting_human");
});

test("chef de projet : une demande de statut qui mentionne un bot lui est adressée normalement", async () => {
  const t = setup(two(), [{ next: null }]);
  await t.converse("@CEO où en est ta tâche ?");
  assert.deepEqual(t.spoken(), ["ceo"]);
});

test("chef de projet : les étiquettes d'actions des bots sont visibles de l'IA", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: null }]);
  const human = t.add("human", "go");
  await t.engine.onHuman(human);
  const reply = t.add("atlas", "Fini.");
  (reply as Msg).chips = [{ kind: "branch", label: "muse/x" }, { kind: "check", label: "tests verts" }];
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(reply);
  const last = t.calls.at(-1)!;
  assert.ok(last.messages.some((m) => m.text.includes("[actions : branch: muse/x ; check: tests verts]")));
});

test("relais : un bot muet est remplacé par un autre bot en ligne, avec la même demande", async () => {
  const room = fakePort(two());
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "@Atlas fais le travail"));
  assert.equal(room.state.turn.speakerId, "atlas");
  const epoch = room.state.turn.epoch;
  now += BOT_TIMEOUT_MS + 1;
  room.state.bots = room.state.bots.map((b) => (b.id === "ceo" ? { ...b, lastSeen: now - 1000 } : b)); // CEO boucle toujours
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.state, "waiting_bot");
  assert.equal(room.state.turn.speakerId, "ceo");
  assert.equal(room.state.turn.lastSpeakerId, "ceo");
  assert.equal(room.state.turn.turnsSinceHuman, 1);
  assert.equal(room.state.turn.epoch, epoch + 1);
  assert.ok(room.state.turn.instruction?.startsWith("Relais"));
  assert.ok(room.state.msgs.some((m) => m.text === "Maestro · Atlas ne répond plus, CEO prend le relais (même demande, reprends depuis le fil)."));
});

test("relais : la consigne d'origine est conservée", () => {
  assert.equal(relayInstruction("Écris le plan."), "Relais : le bot précédent ne répondait plus, reprends la demande de Admin depuis le fil. Consigne d'origine : Écris le plan.");
  assert.ok(!relayInstruction(null).includes("Consigne d'origine"));
});

test("relais : un seul par session, puis la main revient à Admin", async () => {
  const room = fakePort([bot("atlas", "Atlas"), bot("ceo", "CEO"), bot("willo", "Willo")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  const alive = (...ids: string[]) => (room.state.bots = room.state.bots.map((b) => (ids.includes(b.id) ? { ...b, lastSeen: now - 1000 } : b)));
  await engine.onHuman(room.add("human", "@Atlas go"));
  now += BOT_TIMEOUT_MS + 1;
  alive("ceo", "willo");
  await engine.checkTimeout();
  assert.equal(room.state.turn.speakerId, "ceo");
  now += BOT_TIMEOUT_MS + 1;
  alive("willo");
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.state, "waiting_human");
  assert.ok(room.state.msgs.some((m) => m.text === "Maestro · CEO n'a pas répondu (est-il connecté ?). La main est à Admin."));
});

test("relais : pas de relais à la limite des tours sans humain, ni si personne d'autre n'est en ligne, ni pour Maestro", async () => {
  // limite atteinte
  const a = fakePort(two());
  let now = NOW;
  const engineA = new Engine(a.port, null, () => now);
  a.state.turn = { ...IDLE_TURN, state: "waiting_bot", speakerId: "atlas", lastSpeakerId: "atlas", turnsSinceHuman: MAX_TURNS_WITHOUT_HUMAN - 1, epoch: 1, since: now };
  now += BOT_TIMEOUT_MS + 1;
  a.state.bots = a.state.bots.map((b) => ({ ...b, lastSeen: now - 1000 }));
  await engineA.checkTimeout();
  assert.equal(a.state.turn.state, "waiting_human");
  // personne d'autre en ligne
  const b = fakePort(two());
  now = NOW;
  const engineB = new Engine(b.port, null, () => now);
  await engineB.onHuman(b.add("human", "@Atlas go"));
  now += BOT_TIMEOUT_MS + 1; // CEO n'a plus donné signe de vie
  await engineB.checkTimeout();
  assert.equal(b.state.turn.state, "waiting_human");
  // Maestro bloquée : jamais de relais
  const c = fakePort(two());
  now = NOW;
  const engineC = new Engine(c.port, null, () => now);
  c.state.turn = { ...IDLE_TURN, state: "waiting_bot", speakerId: "orchestrator", epoch: 3, since: now };
  now += ORCHESTRATOR_STUCK_MS + 1;
  c.state.bots = c.state.bots.map((x) => ({ ...x, lastSeen: now - 1000 }));
  await engineC.checkTimeout();
  assert.equal(c.state.turn.state, "waiting_human");
});

const resting = (b: BotInfo, reason = "crédit épuisé"): BotInfo => ({ ...b, restUntil: NOW + 3600_000, restReason: reason });

test("repos : un bot mentionné en repos ne reçoit pas la parole ; la demande reste dans le fil", async () => {
  const t = setup([bot("atlas", "Atlas"), resting(bot("ceo", "CEO"))], null);
  await t.converse("@CEO ton avis sur le plan ?");
  assert.deepEqual(t.spoken(), []); // personne n'a parlé
  assert.ok(t.notes().some((n) => n.includes("CEO est en repos") && n.includes("crédit épuisé") && n.includes("présentée à son retour")));
  assert.equal(t.state.turn.state, "waiting_human");
});

test("repos : Maestro ne désigne jamais un bot en repos (l'autre bot disponible parle)", async () => {
  const t = setup([bot("atlas", "Atlas"), resting(bot("ceo", "CEO"))], null);
  await t.converse("une demande pour l'équipe");
  assert.deepEqual(t.spoken(), ["atlas"]);
});

test("repos : le relais d'un bot muet ne va jamais vers un bot en repos", async () => {
  const room = fakePort([bot("atlas", "Atlas"), resting(bot("ceo", "CEO")), bot("claude", "Claude")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "@Atlas fais le travail"));
  assert.equal(room.state.turn.speakerId, "atlas");
  now += BOT_TIMEOUT_MS + 1;
  room.state.bots = room.state.bots.map((b) => (b.id === "atlas" ? b : { ...b, lastSeen: now - 1000 })); // CEO (en repos) et Claude bouclent
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.speakerId, "claude"); // pas CEO : il est en repos
  assert.ok(room.state.msgs.some((m) => m.text.includes("Claude prend le relais")));
});

test("repos : sans autre bot disponible, le chien de garde rend la main au lieu de relayer vers un bot en repos", async () => {
  const room = fakePort([bot("atlas", "Atlas"), resting(bot("ceo", "CEO"))]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "@Atlas fais le travail"));
  now += BOT_TIMEOUT_MS + 1;
  room.state.bots = room.state.bots.map((b) => ({ ...b, lastSeen: now - 1000 }));
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.state, "waiting_human");
  assert.equal(room.state.turn.speakerId, null);
});

test("repos : un repos expiré ne bloque plus la désignation (réveil automatique)", async () => {
  const expired: BotInfo = { ...bot("ceo", "CEO"), restUntil: NOW - 1000, restReason: "pause" };
  const t = setup([bot("atlas", "Atlas"), expired], null);
  await t.converse("@CEO ton avis ?");
  assert.deepEqual(t.spoken(), ["ceo"]);
});

test("@Maestro : elle répond elle-même (chef de projet), sans donner la parole à un bot, et propose des cartes", async () => {
  const t = setup(two(), [{ next: null, reply: "Le plan avance : la fiche est en revue. Prochaine étape : l'explorateur.", proposals: ["Lancer : Explorateur de mémoire (CEO)"] }]);
  await t.converse("@Maestro que penses-tu du risque sur la fiche ?");
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].mode, "answer");
  assert.deepEqual(t.calls[0].agents.map((a) => a.id), ["atlas", "ceo"]); // elle connaît tous les bots pour les nommer
  assert.deepEqual(t.spoken(), []); // aucun bot n'a la parole
  const said = t.state.msgs.find((m) => m.authorId === "orchestrator" && m.kind === "text");
  assert.equal(said?.text, "Le plan avance : la fiche est en revue. Prochaine étape : l'explorateur.");
  const cards = t.state.msgs.filter((m) => m.kind === "proposal");
  assert.deepEqual(cards.map((c) => c.text), ["Lancer : Explorateur de mémoire (CEO)"]);
  assert.equal(t.state.turn.state, "waiting_human");
  assert.equal(t.state.turn.speakerId, null);
});

test("@Maestro + « où on en est ? » : le plan exact, sans appeler l'IA", async () => {
  const t = setup(two(), [{ next: null, reply: "inutile" }]);
  t.state.tasks.push({ id: "a", title: "Fiche d'un bot", owner: "atlas", status: "doing", branch: null, updatedAt: NOW });
  await t.converse("@Maestro où on en est ?");
  assert.equal(t.calls.length, 0);
  assert.match(t.state.msgs.find((m) => m.authorId === "orchestrator" && m.kind === "text")!.text, /Plan du projet : 1 tâche/);
});

test("@Maestro avec un bot mentionné : le bot reçoit la parole normalement, Maestro ne répond pas à sa place", async () => {
  const t = setup(two(), [{ next: null, reply: "ne doit pas être dit" }]);
  await t.converse("@Maestro @CEO donne ton avis");
  assert.deepEqual(t.spoken(), ["ceo"]);
  assert.ok(!t.state.msgs.some((m) => m.text === "ne doit pas être dit"));
});

test("@Maestro sans l'IA : elle le dit au lieu de rester muette ; sans réponse exploitable : elle le dit aussi", async () => {
  const down = setup(two(), [new Error("l'IA a répondu 500")]);
  await down.converse("@Maestro un avis ?");
  assert.ok(down.notes().some((n) => n.includes("IA en erreur")));
  assert.ok(down.notes().some((n) => n.includes("je ne peux pas te répondre")));
  assert.equal(down.state.turn.state, "waiting_human");

  const empty = setup(two(), [{ next: null }]);
  await empty.converse("@maestro ?");
  assert.ok(empty.notes().some((n) => n.includes("je n'ai pas de réponse à te donner")));
});

test("@Maestro dans un salon sans aucun bot : elle répond quand même (l'IA reçoit une liste d'agents vide)", async () => {
  const t = setup([], [{ next: null, reply: "Aucun bot n'est connecté : ouvre « Connecter un bot »." }]);
  await t.converse("@Maestro qui est là ?");
  assert.equal(t.calls[0].agents.length, 0);
  assert.match(t.state.msgs.find((m) => m.authorId === "orchestrator" && m.kind === "text")!.text, /Aucun bot/);
});

test("lot 1 : Maestro reçoit le contexte du salon (rôles par nom de bot) et les règles durables à chaque décision", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: null }]);
  t.state.context = { objective: "Livrer le design v2.", rules: ["Plan validé avant tout codage"], roles: { atlas: "Patron du salon" }, updatedAt: 1, updatedBy: "human" };
  t.state.rules = ["ACME s'écrit toujours en capitales"];
  await t.converse("avance");
  assert.ok(t.calls.length > 0);
  for (const c of t.calls) {
    assert.match(c.context, /Objectif : Livrer le design v2\./);
    assert.match(c.context, /- Atlas : Patron du salon/);
    assert.deepEqual(c.rules, ["ACME s'écrit toujours en capitales"]);
  }
});

test("la note partagée est jointe à la fiche, et une note vide ne la change pas", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: null }]);
  t.state.context = { objective: "Livrer", rules: [], roles: {}, updatedAt: 1, updatedBy: "human" };
  t.state.sharedNote = "Ne pas fusionner sans accord.";
  await t.converse("avance");
  assert.match(t.calls[0].context, /Objectif : Livrer/);
  assert.match(t.calls[0].context, /Note partagée :\nNe pas fusionner sans accord\./);
  const plain = setup(two(), [{ next: "atlas" }, { next: null }]);
  plain.state.context = { objective: "Livrer", rules: [], roles: {}, updatedAt: 1, updatedBy: "human" };
  await plain.converse("avance");
  assert.doesNotMatch(plain.calls[0].context, /Note partagée/);
});

test("lot 1 : la synthèse de Maestro est déposée en mémoire avec le type « état »", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: "ceo" }, { next: null }, { next: null, summary: "Plan posé." }]);
  const kinds: (string | undefined)[] = [];
  const original = t.port.addFact;
  t.port.addFact = async (f) => (kinds.push(f.kind), original(f));
  await t.converse("go");
  assert.deepEqual(kinds, ["state"]);
});

test("the mention picker id chooses the bot, not the typed @name", async () => {
  const t = setup(two(), [{ next: "atlas", reason: "should not be asked" }]);
  const msg = t.add("human", "@Atlas qu'en penses-tu ?");
  msg.targets = ["ceo"];
  await t.engine.onHuman(msg);
  assert.equal(t.state.turn.speakerId, "ceo");
  assert.equal(t.calls.length, 0);
  assert.ok(t.notes().some((note) => note.includes("CEO") && note.includes("mentionné")));
});

test("a picker id that matches no bot does not fall back to the typed @name", async () => {
  const t = setup([bot("atlas", "Atlas", false), bot("ceo", "CEO")], null);
  const msg = t.add("human", "@Atlas hello");
  msg.targets = ["missing"];
  await t.engine.onHuman(msg);
  assert.equal(t.state.turn.speakerId, "ceo");
  assert.ok(t.notes().some((note) => note.includes("seul bot en ligne")));
  assert.ok(!t.notes().some((note) => note.includes("mentionné")));
});

test("two bots with the same name are not chosen from the typed @name alone", async () => {
  const t = setup([bot("atlas-a", "Atlas"), bot("atlas-b", "Atlas")], [{ next: null, reason: "neither" }]);
  await t.converse("@Atlas hello");
  assert.ok(t.notes().some((note) => note.includes("choix par défaut")));
  assert.ok(!t.notes().some((note) => note.includes("mentionné")));
});

test("the same typed name still reaches the bot whose id was picked", async () => {
  const twins = [bot("atlas-a", "Atlas"), bot("atlas-b", "Atlas")];
  const t = setup(twins, [{ next: "atlas-a", reason: "should not be asked" }]);
  const msg = t.add("human", "@Atlas hello");
  msg.targets = ["atlas-b"];
  await t.engine.onHuman(msg);
  assert.equal(t.state.turn.speakerId, "atlas-b");
  assert.equal(t.calls.length, 0);
});

test("a typed @name does not select a bot whose name is only a prefix", async () => {
  const t = setup([bot("c", "C"), bot("ceo", "CEO")], [{ next: null, reason: "done" }]);
  await t.converse("@CEO hello");
  assert.deepEqual(t.spoken(), ["ceo"]);
  assert.ok(t.notes().some((note) => note.includes("mentionné")));
});

test("l'orchestrateur sait qui est en ligne, qui ne l'est pas, et ce que fait chacun", async () => {
  const working: BotInfo = { ...bot("claude", "Claude"), activity: "Je relis le plan", activityTs: NOW - 5_000 };
  const stale: BotInfo = { ...bot("muse", "Muse"), activity: "Ancienne tâche", activityTs: NOW - 10 * 60_000 };
  const gone: BotInfo = { ...bot("grok", "Grok", false), activity: "Je travaille", activityTs: NOW - 5_000 };
  const t = setup([working, stale, gone], [{ next: null, reply: "Voilà." }]);
  await t.engine.onHuman(t.add("human", "@Maestro qui est là ?"));
  const roles = Object.fromEntries(t.calls[0].agents.map((a) => [a.id, a.role]));
  assert.equal(roles.claude, "(en ligne, en ce moment : Je relis le plan) Claude rôle");
  assert.equal(roles.muse, "(en ligne) Muse rôle");
  assert.equal(roles.grok, "(hors ligne, ne pas désigner) Grok rôle");
});

test("une routine donne un seul tour au bot nommé, sans IA et sans carte à valider", async () => {
  const t = setup(two(), [{ next: "ceo", reason: "ne doit pas servir", proposals: ["Déployer"] }]);
  const grant = await t.engine.grantRoutine({ botId: "atlas", name: "standup", text: "Fais le point.", firedAt: NOW - 1000, ttlMs: 60_000, dedupeKey: "routine-1" });
  assert.equal(grant.ok, true);
  assert.equal(t.state.turn.speakerId, "atlas");
  assert.equal(t.state.turn.routineHold, true);
  assert.equal(t.state.turn.instruction, "Fais le point.");
  const reply = t.add("atlas", "Rien à signaler.");
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(reply);
  assert.deepEqual(t.spoken(), ["atlas"]);
  assert.equal(t.state.turn.state, "waiting_human");
  assert.equal(t.state.turn.routineHold, false);
  assert.equal(t.calls.length, 0);
  assert.equal(t.state.msgs.some((m) => m.kind === "proposal"), false);
  assert.ok(t.notes().some((n) => n.includes("routine terminée")));
});

test("une routine n'interrompt pas un tour déjà en cours", async () => {
  const t = setup(two(), [{ next: "atlas" }]);
  await t.engine.onHuman(t.add("human", "travaille"));
  assert.equal(t.state.turn.speakerId, "atlas");
  const epoch = t.state.turn.epoch;
  const grant = await t.engine.grantRoutine({ botId: "ceo", name: "ping", text: "Ping.", firedAt: NOW, ttlMs: 60_000, dedupeKey: "routine-2" });
  assert.equal(grant.ok, false);
  if (!grant.ok) assert.equal(grant.reason, "busy");
  assert.equal(t.state.turn.speakerId, "atlas");
  assert.equal(t.state.turn.epoch, epoch);
});

test("API bot: the driver runs when the floor is granted; MCP bots are unchanged", async () => {
  const apiBot: BotInfo = { id: "spark", name: "Spark", role: "API", lastSeen: 0, mode: "api", hasApiKey: true };
  const room = fakePort([apiBot]);
  const runs: string[] = [];
  const engine = new Engine(room.port, null, () => NOW, {
    async run({ botId }) {
      runs.push(botId);
      const m = room.add(botId, "réponse API");
      room.state.turn = { ...room.state.turn, speakerId: null };
      await engine.onBotReply(m);
      return { ok: true };
    },
  });
  await engine.onHuman(room.add("human", "@Spark salut"));
  assert.deepEqual(runs, ["spark"]);
  assert.equal(room.state.msgs.some((m) => m.authorId === "spark" && m.text === "réponse API"), true);
  assert.equal(room.state.turn.state, "waiting_human");
});

test("API bot without a key is offline; driver error releases the floor with a clear note", async () => {
  const offline: BotInfo = { id: "spark", name: "Spark", role: "API", lastSeen: 0, mode: "api", hasApiKey: false };
  const room = fakePort([offline]);
  const engine = new Engine(room.port, null, () => NOW, {
    async run() {
      return { ok: false, error: "Clé API manquante." };
    },
  });
  await engine.onHuman(room.add("human", "@Spark salut"));
  const notes = room.state.msgs.filter((m) => m.kind === "system").map((m) => m.text);
  assert.ok(notes.some((n) => /hors ligne/.test(n)));
  assert.equal(room.state.turn.state, "waiting_human");
});

test("API bot: grantRoutine drives the provider (routines do not stall)", async () => {
  const apiBot: BotInfo = { id: "spark", name: "Spark", role: "API", lastSeen: 0, mode: "api", hasApiKey: true };
  const room = fakePort([apiBot]);
  const runs: string[] = [];
  const engine = new Engine(room.port, null, () => NOW, {
    async run({ botId }) {
      runs.push(botId);
      return { ok: true };
    },
  });
  const grant = await engine.grantRoutine({
    botId: "spark",
    name: "standup",
    text: "Fais le point.",
    firedAt: NOW - 1000,
    ttlMs: 60_000,
    dedupeKey: "routine-api-1",
  });
  assert.equal(grant.ok, true);
  assert.deepEqual(runs, ["spark"]);
});

test("API bot: driver throw releases the floor to the human", async () => {
  const apiBot: BotInfo = { id: "spark", name: "Spark", role: "API", lastSeen: NOW, mode: "api", hasApiKey: true };
  const room = fakePort([apiBot]);
  const engine = new Engine(room.port, null, () => NOW, {
    async run() {
      throw new Error("boom");
    },
  });
  await engine.onHuman(room.add("human", "@Spark salut"));
  const notes = room.state.msgs.filter((m) => m.kind === "system").map((m) => m.text);
  assert.ok(notes.some((n) => /impossible|main/.test(n)));
  assert.equal(room.state.turn.state, "waiting_human");
  assert.equal(room.state.turn.speakerId, null);
});

test("API bot: when one AI fails, another available bot takes over; a second failure returns the floor to the human", async () => {
  const bad: BotInfo = { id: "gemini", name: "Gemini", role: "API", lastSeen: NOW, mode: "api", hasApiKey: true };
  const good: BotInfo = { id: "spark", name: "Spark", role: "API", lastSeen: NOW, mode: "api", hasApiKey: true };
  const room = fakePort([bad, good]);
  const runs: string[] = [];
  const engine = new Engine(room.port, null, () => NOW, {
    async run({ botId }) {
      runs.push(botId);
      return botId === "gemini" ? { ok: false, error: "Le fournisseur a répondu 404." } : { ok: true };
    },
  });
  await engine.onHuman(room.add("human", "@Gemini salut"));
  assert.deepEqual(runs, ["gemini", "spark"]);
  assert.equal(room.state.turn.speakerId, "spark");
  assert.equal(room.state.turn.state, "waiting_bot");
  assert.ok(room.state.msgs.some((m) => m.text === "Maestro · Gemini : Le fournisseur a répondu 404. Spark prend le relais (même demande, reprends depuis le fil)."));

  const both = fakePort([bad, { ...good, id: "other", name: "Other" }]);
  const failing = new Engine(both.port, null, () => NOW, {
    async run() {
      return { ok: false, error: "En panne." };
    },
  });
  await failing.onHuman(both.add("human", "@Gemini salut"));
  assert.equal(both.state.turn.state, "waiting_human");
  assert.equal(both.state.msgs.filter((m) => m.text.includes("prend le relais")).length, 1);
  assert.ok(both.state.msgs.some((m) => /Other : En panne\. La main est à Admin\./.test(m.text)));
});

test("reply threads: floor and 5-turn limit stay per room across two threads", async () => {
  const t = setup(two(), [{ next: "atlas" }, { next: "ceo" }, { next: "atlas" }, { next: "ceo" }, { next: "atlas" }, { next: null, summary: "Done." }]);
  const rootA = t.add("atlas", "Root A answer");
  const rootB = t.add("atlas", "Root B answer");
  await t.engine.onHuman(t.add("human", "@Atlas detail on A?", "text", rootA.id));
  assert.equal(t.state.turn.threadId, rootA.id);
  assert.equal(t.state.turn.speakerId, "atlas");
  // One room floor: a second thread cannot start a parallel speaker while the first holds it.
  assert.equal(t.state.turn.state, "waiting_bot");
  const replyA = t.add("atlas", "Detail for A", "text", rootA.id);
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(replyA);
  assert.equal(t.state.turn.turnsSinceHuman, 1);
  // Switching threads still uses the same room turn counter/epoch rules.
  await t.engine.onHuman(t.add("human", "@CEO detail on B?", "text", rootB.id));
  assert.equal(t.state.turn.threadId, rootB.id);
  assert.equal(t.state.turn.turnsSinceHuman, 0);
  assert.equal(t.state.turn.speakerId, "ceo");
  const before = t.spoken().length;
  for (let i = 0; i < 12; i++) {
    const { state, speakerId } = t.state.turn;
    if (state !== "waiting_bot" || !speakerId || speakerId === "orchestrator") break;
    const m = t.add(speakerId, `thread-B-${i}`, "text", rootB.id);
    t.state.turn = { ...t.state.turn, speakerId: null };
    await t.engine.onBotReply(m);
  }
  assert.equal(t.spoken().length - before, MAX_TURNS_WITHOUT_HUMAN);
  assert.equal(t.state.turn.state, "waiting_human");
  assert.equal(t.state.turn.threadId, null);
});

test("reply threads: watchdog still acts on the room floor when turn.threadId is set", async () => {
  const room = fakePort(two());
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  room.state.turn = {
    ...IDLE_TURN,
    state: "waiting_bot",
    speakerId: "atlas",
    lastSpeakerId: "atlas",
    turnsSinceHuman: 1,
    epoch: 2,
    since: now,
    threadId: "root-1",
  };
  now += BOT_TIMEOUT_MS + 1;
  room.state.bots = room.state.bots.map((b) => ({ ...b, lastSeen: now - 1000 }));
  assert.equal(await engine.checkTimeout(), true);
  // With another bot online the watchdog relays (still one room floor); threadId does not add a second floor.
  assert.equal(room.state.turn.state, "waiting_bot");
  assert.equal(room.state.turn.speakerId, "ceo");
  assert.equal(room.state.turn.turnsSinceHuman, 2);
  assert.ok(room.state.msgs.some((m) => m.text.includes("prend le relais")));
});

test("reply threads: human message without threadId clears turn.threadId", async () => {
  const t = setup([bot("atlas", "Atlas")], null);
  const root = t.add("atlas", "Earlier answer");
  await t.engine.onHuman(t.add("human", "@Atlas follow-up", "text", root.id));
  assert.equal(t.state.turn.threadId, root.id);
  const reply = t.add("atlas", "ok", "text", root.id);
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(reply);
  await t.engine.onHuman(t.add("human", "@Atlas main timeline"));
  assert.equal(t.state.turn.threadId, null);
  assert.equal(t.state.turn.speakerId, "atlas");
});

test("queue: running reply is kept; drain posts human text with authorUid and starts one next round", async () => {
  const room = fakePort([bot("atlas", "Atlas")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "first ask"));
  assert.equal(room.state.turn.speakerId, "atlas");
  const epochWhileWorking = room.state.turn.epoch;
  const enqueueTs = NOW - 50_000;
  room.state.turn = {
    ...room.state.turn,
    queuedHuman: [
      { id: "q1", text: "also handle leap years", authorUid: "alice", ts: enqueueTs },
      { id: "q2", text: "and time zones", authorUid: "bob", ts: enqueueTs + 1 },
    ],
  };
  const reply = room.add("atlas", "done with first ask");
  room.state.turn = { ...room.state.turn, speakerId: null };
  // Drain clock advances past the bot reply so the promoted message sorts after it.
  now = reply.ts + 1;
  await engine.onBotReply(reply);
  assert.ok(room.state.turn.epoch > epochWhileWorking);
  assert.equal(room.state.turn.handled, "q1");
  assert.equal(room.state.turn.turnsSinceHuman, 0);
  assert.equal(room.state.turn.queuedHuman?.length, 1);
  assert.equal(room.state.turn.queuedHuman?.[0].id, "q2");
  const promoted = room.state.msgs.find((m) => m.id === "q1");
  assert.ok(promoted);
  assert.equal(promoted?.kind, "text");
  assert.equal(promoted?.authorId, "human");
  assert.equal(promoted?.text, "also handle leap years");
  assert.equal((promoted as Msg & { authorUid?: string }).authorUid, "alice");
  // Drain-time ts: after the bot reply it waited for, not the enqueue time.
  assert.ok((promoted?.ts ?? 0) > reply.ts);
  assert.notEqual(promoted?.ts, enqueueTs);
  assert.equal((promoted as Msg & { queuedAt?: number }).queuedAt, enqueueTs);
  assert.equal(room.state.turn.speakerId, "atlas");
});

test("queue: watchdog without relay drains the first queued item", async () => {
  const room = fakePort([bot("atlas", "Atlas")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "go"));
  room.state.turn = {
    ...room.state.turn,
    queuedHuman: [{ id: "q1", text: "queued after timeout", authorUid: "alice", ts: now, threadId: "root-1" }],
  };
  now += BOT_TIMEOUT_MS + 1;
  // Keep the only bot online so the drained round can claim the floor (and keep threadId).
  room.state.bots = room.state.bots.map((b) => ({ ...b, lastSeen: now - 1000 }));
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.handled, "q1");
  assert.equal(room.state.turn.threadId, "root-1");
  const promoted = room.state.msgs.find((m) => m.id === "q1");
  assert.equal(promoted?.kind, "text");
  assert.equal(promoted?.threadId, "root-1");
  assert.equal((promoted as Msg & { authorUid?: string }).authorUid, "alice");
});

test("steer on turn does not bump epoch or turnsSinceHuman; watchdog clock unchanged", async () => {
  const room = fakePort([bot("atlas", "Atlas")]);
  let now = NOW;
  const engine = new Engine(room.port, null, () => now);
  await engine.onHuman(room.add("human", "go"));
  const epoch = room.state.turn.epoch;
  const since = room.state.turn.since;
  const turns = room.state.turn.turnsSinceHuman;
  room.state.turn = {
    ...room.state.turn,
    steers: [{ id: "s1", text: "also handle leap years", authorUid: "alice", ts: now }],
  };
  assert.equal(room.state.turn.epoch, epoch);
  assert.equal(room.state.turn.turnsSinceHuman, turns);
  now = since + BOT_TIMEOUT_MS + 1;
  assert.equal(await engine.checkTimeout(), true);
  assert.equal(room.state.turn.state, "waiting_human");
  assert.deepEqual(room.state.turn.steers, []);
});

test("queue after turn cap: drained message still resets turnsSinceHuman", async () => {
  const t = setup([bot("atlas", "Atlas")], null);
  t.state.turn = {
    ...IDLE_TURN,
    state: "waiting_bot",
    speakerId: "atlas",
    lastSpeakerId: "atlas",
    turnsSinceHuman: MAX_TURNS_WITHOUT_HUMAN - 1,
    epoch: 3,
    since: NOW,
    queuedHuman: [{ id: "q-cap", text: "next ask after cap", authorUid: "alice", ts: NOW }],
  };
  const reply = t.add("atlas", "last bot reply");
  t.state.turn = { ...t.state.turn, speakerId: null };
  await t.engine.onBotReply(reply);
  assert.equal(t.state.turn.turnsSinceHuman, 0);
  assert.equal(t.state.turn.handled, "q-cap");
  assert.ok(t.state.msgs.some((m) => m.id === "q-cap" && m.kind === "text"));
});

test("onHuman interrupt clears queuedHuman and steers", async () => {
  const t = setup([bot("atlas", "Atlas")], null);
  await t.engine.onHuman(t.add("human", "first"));
  t.state.turn = {
    ...t.state.turn,
    queuedHuman: [{ id: "q1", text: "later", authorUid: "alice", ts: 1 }],
    steers: [{ id: "s1", text: "note", authorUid: "alice", ts: 1 }],
  };
  await t.engine.onHuman(t.add("human", "replace"));
  assert.deepEqual(t.state.turn.queuedHuman, []);
  assert.deepEqual(t.state.turn.steers, []);
  assert.equal(t.state.turn.handled, t.state.msgs.filter((m) => m.authorId === "human").at(-1)?.id);
});
