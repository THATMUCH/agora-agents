import { describe, expect, it } from "vitest";
import { ORCHESTRATOR, botAgent } from "../data/agents";
import type { MemoryFact, Message } from "../types";
import { activeProposal, badgeFor, isQuestion, orchestratorTour, latestFact, parseBlocks, pendingProposals, proposalTarget, railStatus } from "./chatLogic";

const NOW = new Date("2026-11-22T14:00:00").getTime();
const bot = botAgent("muse", { name: "muse Code", subtitle: "Meta · Muse" });
const resting = botAgent("cc", {
  name: "Claude Code",
  subtitle: "Anthropic · Claude",
  restUntil: new Date("2026-11-22T15:10:00").getTime(),
  restReason: "crédit épuisé",
});

describe("parseBlocks : paragraphes et listes d'un message", () => {
  it("un paragraphe par ligne, lignes vides ignorées", () => {
    expect(parseBlocks("Première phrase.\n\nDeuxième paragraphe.")).toEqual([
      { type: "p", text: "Première phrase." },
      { type: "p", text: "Deuxième paragraphe." },
    ]);
  });

  it("les lignes en ✓, - ou • deviennent une seule liste ; ✓ marque les éléments cochés", () => {
    expect(parseBlocks("Prêt :\n✓ Tests verts\n- Relire la branche\n• Noter la décision\nReste la fusion.")).toEqual([
      { type: "p", text: "Prêt :" },
      {
        type: "list",
        items: [
          { text: "Tests verts", check: true },
          { text: "Relire la branche", check: false },
          { text: "Noter la décision", check: false },
        ],
      },
      { type: "p", text: "Reste la fusion." },
    ]);
  });

  it("« - ✓ … » est coché, les tirets dans le texte courant ne créent pas de liste", () => {
    expect(parseBlocks("- ✓ Fait\nUn mot-valise reste du texte.")).toEqual([
      { type: "list", items: [{ text: "Fait", check: true }] },
      { type: "p", text: "Un mot-valise reste du texte." },
    ]);
  });

  it("texte vide : aucun bloc", () => {
    expect(parseBlocks("  \n \n")).toEqual([]);
  });
});

describe("badge d'état en haut de la carte d'un bot", () => {
  it("en ligne, au travail, hors ligne", () => {
    expect(badgeFor(bot, { muse: { lastSeen: NOW - 5_000 } }, NOW)).toEqual({ tone: "online", label: "En ligne" });
    expect(
      badgeFor(bot, { muse: { lastSeen: NOW - 5_000, activity: { text: "Travaille sur la validation", ts: NOW - 5_000 } } }, NOW),
    ).toEqual({ tone: "working", label: "Travaille sur la validation" });
    expect(badgeFor(bot, {}, NOW)).toEqual({ tone: "offline", label: "Hors ligne" });
  });

  it("en repos : heure de retour et raison, comme la maquette", () => {
    expect(badgeFor(resting, {}, NOW)).toEqual({ tone: "resting", label: "En repos jusqu'à 15:10 · crédit épuisé" });
  });

  it("Maestro n'a pas de badge d'état (sa carte porte la pastille de tour)", () => {
    expect(badgeFor(ORCHESTRATOR, { orchestrator: { lastSeen: NOW } }, NOW)).toBeNull();
  });
});

describe("état des bots dans la colonne de droite", () => {
  it("libellés courts et pastilles : repos sans la raison, Maestro en orchestration quand un tour tourne", () => {
    expect(railStatus(resting, {}, NOW, false)).toEqual({ tone: "resting", label: "En repos jusqu'à 15:10" });
    expect(railStatus(ORCHESTRATOR, { orchestrator: { lastSeen: NOW - 5_000 } }, NOW, true)).toEqual({ tone: "orchestrator", label: "Orchestration active" });
    expect(railStatus(bot, {}, NOW, false)).toEqual({ tone: "offline", label: "Hors ligne · jamais vu" });
  });
});

const msg = (patch: Partial<Message>): Message => ({ id: "m", authorId: "muse", kind: "text", text: "…", ts: NOW, ...patch });

describe("colonne de droite : décisions et mémoire", () => {
  it("seules les cartes en attente partent dans la colonne", () => {
    const messages = [
      msg({ id: "a" }),
      msg({ id: "b", kind: "proposal", status: "pending", authorId: "orchestrator" }),
      msg({ id: "c", kind: "proposal", status: "validated", authorId: "orchestrator" }),
      msg({ id: "d", kind: "proposal", status: "rejected", authorId: "orchestrator" }),
    ];
    expect(pendingProposals(messages).map((m) => m.id)).toEqual(["b"]);
  });

  it("le fait mis en avant est le plus récent déposé", () => {
    const facts: MemoryFact[] = [
      { id: "1", text: "Ancien", source: "Admin", ts: NOW - 10_000 },
      { id: "2", text: "Récent", source: "Atlas", ts: NOW - 1_000 },
    ];
    expect(latestFact(facts)?.id).toBe("2");
    expect(latestFact([])).toBeNull();
  });
});

describe("pastille « Tour N sur 5 » de la carte de Maestro", () => {
  it("sur son dernier message texte, seulement pendant une séquence en cours", () => {
    const messages = [
      msg({ id: "h", authorId: "human" }),
      msg({ id: "c1", authorId: "orchestrator" }),
      msg({ id: "b1", authorId: "muse" }),
      msg({ id: "p", authorId: "orchestrator", kind: "proposal", status: "pending" }),
    ];
    expect(orchestratorTour(messages, 3)).toEqual({ messageId: "c1", label: "Tour 3 sur 5" });
    expect(orchestratorTour(messages, 0)).toBeNull();
    expect(orchestratorTour([msg({ id: "h", authorId: "human" })], 2)).toBeNull();
  });
});

describe("cartes dans le fil : une à la fois", () => {
  const card = (id: string, text: string, extra: Partial<Message> = {}) => msg({ id, kind: "proposal", status: "pending", authorId: "orchestrator", text, ...extra });

  it("seule la plus ancienne carte en attente est active ; les autres attendent", () => {
    const messages = [card("a", "Publier jeudi", { status: "validated" }), card("b", "Lancer : page (Atlas)"), card("c", "Autre décision")];
    expect(activeProposal(messages)?.id).toBe("b");
    expect(activeProposal([messages[0]])).toBeNull();
    expect(activeProposal([])).toBeNull();
  });

  it("une carte qui finit par « ? » est une question ; un branchement ne l'est jamais", () => {
    expect(isQuestion(card("q", "Quelle langue pour la page ?  "))).toBe(true);
    expect(isQuestion(card("d", "Publier jeudi"))).toBe(false);
    expect(isQuestion(card("s", "Mettre « Claude » en ligne ?", { setup: true }))).toBe(false);
    expect(isQuestion(msg({ id: "t", text: "Tu viens ?" }))).toBe(false);
  });

  it("le bot proposé est celui nommé dans la décision, jamais Maestro, jamais un nom collé dans un mot", () => {
    const atlas = botAgent("atlas", { name: "Atlas", subtitle: "Meta · Muse" });
    const ceo = botAgent("ceo", { name: "CEO", subtitle: "xAI · Grok" });
    const agents = [ORCHESTRATOR, atlas, ceo];
    expect(proposalTarget(card("a", "Lancer : page d'accueil (Atlas)"), agents)?.id).toBe("atlas");
    expect(proposalTarget(card("b", "Valider la fusion dans main"), agents)).toBeNull();
    expect(proposalTarget(card("c", "Atlasien et ceremonie"), agents)).toBeNull();
    expect(proposalTarget(card("d", `${ORCHESTRATOR.name} décide`), agents)).toBeNull();
  });
});
