import { describe, expect, it } from "vitest";
import { ORCHESTRATOR, botAgent } from "./agents";
import { answerProposal, interruptRoom, resolveProposal, sendHumanMessage } from "./actions";
import { MemoryRoomStore } from "./store";
import type { Message } from "../types";

// Salon de test : deux bots du registre + Maestro (les bots viennent de Firestore en production).
const TEST_AGENTS = [
  botAgent("atlas", { name: "Atlas", subtitle: "Meta · Muse", initials: "P" }),
  botAgent("ceo", { name: "CEO", subtitle: "xAI · Grok", initials: "C" }),
  ORCHESTRATOR,
];
const fresh = () => new MemoryRoomStore(TEST_AGENTS);

describe("écrire et interrompre (Maestro, elle, répond côté serveur)", () => {
  it("un message de Admin est simplement posté : le navigateur ne pilote plus les bots", () => {
    const store = fresh();
    sendHumanMessage(store, "  lance le plan  ");
    sendHumanMessage(store, "   ");
    expect(store.getSnapshot().messages.map((m) => [m.authorId, m.text])).toEqual([["human", "lance le plan"]]);
    expect(store.getSnapshot().turn.state).toBe("idle");
  });

  it("Interrompre : rend la main, change d'epoch (périme le serveur) et le dit", () => {
    const store = fresh();
    store.setTurn({
      state: "waiting_bot",
      speakerId: "atlas",
      instruction: "Atlas, vas-y.",
      epoch: 3,
      queuedHuman: [{ id: "q1", text: "later", authorUid: "local", ts: 1 }],
      steers: [{ id: "s1", text: "note", authorUid: "local", ts: 1 }],
    });
    interruptRoom(store);
    const t = store.getSnapshot().turn;
    expect([t.state, t.speakerId, t.instruction, t.epoch]).toEqual(["waiting_human", null, null, 4]);
    expect(t.queuedHuman).toEqual([]);
    expect(t.steers).toEqual([]);
    expect(store.getSnapshot().messages.at(-1)?.text).toBe("Maestro · tour interrompu, la main est à Admin.");
  });

  it("Interrompre quand rien n'est en cours : ne fait rien", () => {
    const store = fresh();
    interruptRoom(store);
    expect(store.getSnapshot().messages).toEqual([]);
  });

  it("queue while busy appends to turn without a transcript message", () => {
    const store = fresh();
    store.setTurn({ state: "waiting_bot", speakerId: "atlas", epoch: 1 });
    const result = sendHumanMessage(store, "also handle leap years", "queue");
    expect(result.ok).toBe(true);
    expect(store.getSnapshot().messages.filter((m) => m.authorId === "human")).toEqual([]);
    expect(store.getSnapshot().turn.queuedHuman?.map((q) => q.text)).toEqual(["also handle leap years"]);
  });

  it("steer while busy appends a note without bumping epoch", () => {
    const store = fresh();
    store.setTurn({ state: "waiting_bot", speakerId: "atlas", epoch: 5, turnsSinceHuman: 2 });
    const result = sendHumanMessage(store, "nudge", "steer");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.mode).toBe("steer");
    const t = store.getSnapshot().turn;
    expect(t.epoch).toBe(5);
    expect(t.turnsSinceHuman).toBe(2);
    expect(t.steers?.map((s) => s.text)).toEqual(["nudge"]);
  });

  it("demo queue and steer refuse past the caps without posting", () => {
    const store = fresh();
    store.setTurn({
      state: "waiting_bot",
      speakerId: "atlas",
      epoch: 1,
      queuedHuman: [
        { id: "q0", text: "a", authorUid: "local", ts: 1 },
        { id: "q1", text: "b", authorUid: "local", ts: 2 },
        { id: "q2", text: "c", authorUid: "local", ts: 3 },
      ],
    });
    const fullQ = sendHumanMessage(store, "overflow", "queue");
    expect(fullQ.ok).toBe(false);
    if (!fullQ.ok) expect(fullQ.error).toMatch(/Queue full/);
    expect(store.getSnapshot().messages).toEqual([]);

    store.setTurn({
      state: "waiting_bot",
      speakerId: "atlas",
      epoch: 1,
      queuedHuman: [],
      steers: Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, text: `n${i}`, authorUid: "local", ts: i })),
    });
    const fullS = sendHumanMessage(store, "one more", "steer");
    expect(fullS.ok).toBe(false);
    if (!fullS.ok) expect(fullS.error).toMatch(/Too many notes/);
  });
});

describe("cartes à valider (Valider / Modifier / Refuser)", () => {
  const withCards = (...texts: string[]) => {
    const store = fresh();
    for (const text of texts) store.postMessage({ authorId: "orchestrator", kind: "proposal", text, status: "pending" });
    return store;
  };
  const cards = (s: MemoryRoomStore) => s.getSnapshot().messages.filter((m) => m.kind === "proposal");

  it("Valider dépose la décision en mémoire, attribuée à Admin ; une carte tranchée ne rejoue pas", () => {
    const store = withCards("Publier jeudi");
    const id = cards(store)[0].id;
    expect(store.getSnapshot().memory).toEqual([]); // rien avant validation
    resolveProposal(store, id, "validated");
    resolveProposal(store, id, "validated"); // double clic
    resolveProposal(store, id, "rejected"); // déjà tranchée
    expect(cards(store)[0].status).toBe("validated");
    expect(store.getSnapshot().memory).toEqual([expect.objectContaining({ text: "Décision : Publier jeudi", source: "Admin (validé)" })]);
  });

  it("valider une carte ne donne la main à aucun bot (seul un humain agit)", () => {
    const store = withCards("Publier jeudi");
    const before = store.getSnapshot().turn;
    resolveProposal(store, cards(store)[0].id, "validated");
    const after = store.getSnapshot().turn;
    expect([after.state, after.speakerId, after.epoch]).toEqual([before.state, before.speakerId, before.epoch]);
  });

  it("répondre à une carte-question : la réponse part comme message d'Admin, la carte est close, rien en mémoire", () => {
    const store = withCards("Quelle langue pour la page ?");
    const id = cards(store)[0].id;
    answerProposal(store, id, "   ");
    expect(cards(store)[0].status).toBe("pending");
    answerProposal(store, id, "  Les deux  ");
    answerProposal(store, id, "Encore"); // déjà close
    expect(cards(store)[0].status).toBe("validated");
    expect(store.getSnapshot().memory).toEqual([]);
    expect(store.getSnapshot().messages.filter((m) => m.authorId === "human").map((m) => m.text)).toEqual(["Les deux"]);
  });

  it("une carte de branchement se valide sans rien ajouter à la mémoire", () => {
    const store = fresh();
    store.postMessage({ authorId: "orchestrator", kind: "proposal", text: "Mettre « Claude » en ligne", status: "pending", setup: true });
    const [card] = cards(store);
    resolveProposal(store, card.id, "validated");
    expect(cards(store)[0].status).toBe("validated");
    expect(store.getSnapshot().memory).toEqual([]);
  });

  it("Modifier : le texte retouché entre en mémoire ; Refuser n'écrit rien", () => {
    const store = withCards("Publier jeudi", "Tout supprimer");
    const [a, b] = cards(store);
    resolveProposal(store, a.id, "validated", "  Publier vendredi  ");
    resolveProposal(store, b.id, "rejected");
    const after = cards(store);
    expect([after[0].status, after[0].text, after[1].status]).toEqual(["validated", "Publier vendredi", "rejected"]);
    expect(store.getSnapshot().memory.map((f) => f.text)).toEqual(["Décision : Publier vendredi"]);
  });
});

describe("mémoire partagée : ajouter, modifier, supprimer", () => {
  it("CRUD sur les faits du salon", () => {
    const store = fresh();
    store.addFact({ text: "ACME en capitales", source: "Admin" });
    store.addFact({ text: "Échéance jeudi", source: "CEO" });
    const [recent, old] = store.getSnapshot().memory; // le plus récent d'abord
    store.updateFact(old.id, "ACME s'écrit toujours en capitales");
    store.removeFact(recent.id);
    expect(store.getSnapshot().memory.map((f) => f.text)).toEqual(["ACME s'écrit toujours en capitales"]);
    expect(store.getSnapshot().memory[0].source).toBe("Admin"); // la provenance est conservée
  });
});

describe("skills du salon : créer, modifier, supprimer, transférer", () => {
  it("création : nom nettoyé, longueurs bornées, nom vide refusé", () => {
    const store = fresh();
    expect(store.addSkill({ name: "   ", owner: "atlas" })).toBe(false);
    expect(store.addSkill({ name: "  Rédiger   une   offre ", description: "x".repeat(900), owner: "atlas" })).toBe(true);
    const [s] = store.getSnapshot().skills;
    expect(s.name).toBe("Rédiger une offre");
    expect(s.description.length).toBe(500);
    expect(s.owner).toBe("atlas");
  });

  it("modification : change le nom / la description, jamais le propriétaire ; un nom vide ne passe pas", () => {
    const store = fresh();
    store.addSkill({ name: "Offre", description: "v1", owner: "atlas" });
    const id = store.getSnapshot().skills[0].id;
    store.updateSkill(id, { description: "v2" });
    store.updateSkill(id, { name: "   " });
    const s = store.getSnapshot().skills[0];
    expect([s.name, s.description, s.owner]).toEqual(["Offre", "v2", "atlas"]);
  });

  it("transfert : seulement vers un agent connu ou vers Admin ; suppression", () => {
    const store = fresh();
    store.addSkill({ name: "Offre", owner: "atlas" });
    const id = store.getSnapshot().skills[0].id;
    store.transferSkill(id, "ceo");
    expect(store.getSnapshot().skills[0].owner).toBe("ceo");
    store.transferSkill(id, "pirate");
    expect(store.getSnapshot().skills[0].owner).toBe("ceo");
    store.transferSkill(id, "human");
    expect(store.getSnapshot().skills[0].owner).toBe("human");
    store.removeSkill(id);
    expect(store.getSnapshot().skills).toEqual([]);
  });
});

describe("bots par salon", () => {
  it("un salon sans liste accueille tous les bots du compte ; choisir les participants ne garde qu'eux (et Maestro)", () => {
    const store = fresh();
    expect(store.getSnapshot().roomBotIds).toBeNull();
    expect(store.getSnapshot().agents.map((a) => a.id)).toEqual(["atlas", "ceo", "orchestrator"]);
    store.setRoomBots(["ceo"]);
    expect(store.getSnapshot().agents.map((a) => a.id)).toEqual(["ceo", "orchestrator"]);
    expect(store.getSnapshot().accountBots.map((a) => a.id)).toEqual(["atlas", "ceo"]); // le compte, lui, garde tout
    store.setRoomBots([]);
    expect(store.getSnapshot().agents.map((a) => a.id)).toEqual(["orchestrator"]);
  });
});

describe("lot 1 : types de faits et contexte du salon", () => {
  it("une carte validée dépose un fait de type « décision » ; Admin peut changer le type d'un fait", () => {
    const store = fresh();
    store.postMessage({ authorId: "orchestrator", kind: "proposal", text: "Publier jeudi", status: "pending" });
    resolveProposal(store, store.getSnapshot().messages[0].id, "validated");
    expect(store.getSnapshot().memory[0]).toEqual(expect.objectContaining({ text: "Décision : Publier jeudi", kind: "decision" }));
    store.addFact({ text: "ACME en capitales", source: "Admin" });
    const id = store.getSnapshot().memory[0].id;
    store.updateFactKind(id, "rule");
    expect(store.getSnapshot().memory[0].kind).toBe("rule");
  });

  it("contexte du salon : vide au départ, nettoyé et signé à l'écriture", () => {
    const store = fresh();
    expect(store.getSnapshot().context).toEqual({ objective: "", rules: [], roles: {}, updatedAt: 0, updatedBy: "" });
    store.setRoomContext({ objective: "  Livrer le design v2. ", rules: ["Tests verts ", ""], roles: { atlas: "Patron du salon" } });
    const c = store.getSnapshot().context;
    expect([c.objective, c.rules, c.roles, c.updatedBy]).toEqual(["Livrer le design v2.", ["Tests verts"], { atlas: "Patron du salon" }, "human"]);
    expect(c.updatedAt).toBeGreaterThan(0);
  });

  it("note partagée : version périmée ou secret, rien n'est écrit", async () => {
    const store = fresh();
    const saved = await store.saveSharedNote("But du salon", 0);
    expect(saved).toEqual({ ok: true, version: 1, note: "But du salon" });
    const stale = await store.saveSharedNote("Autre", 0);
    expect(stale.ok).toBe(false);
    expect(store.getSnapshot().shared.note).toBe("But du salon");
    const secret = await store.saveSharedNote("AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345", 1);
    expect(secret.ok).toBe(false);
    expect(store.getSnapshot().shared.noteVersion).toBe(1);
  });
});

describe("MemoryRoomStore : messages plus anciens", () => {
  const old = (id: string, ts: number): Message => ({ id, authorId: "human", kind: "text", text: id, ts });

  it("sans archive, rien à charger", async () => {
    const store = new MemoryRoomStore();
    expect(store.getSnapshot().hasOlderMessages).toBe(false);
    expect(await store.loadOlderMessages()).toBe(false);
  });

  it("avec une archive, charge les anciens en tête puis le bouton disparaît", async () => {
    const store = new MemoryRoomStore(undefined, { messages: [old("c", 30)] }, [old("a", 10), old("b", 20)]);
    expect(store.getSnapshot().hasOlderMessages).toBe(true);
    expect(await store.loadOlderMessages()).toBe(false);
    expect(store.getSnapshot().messages.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(store.getSnapshot().hasOlderMessages).toBe(false);
  });
});
