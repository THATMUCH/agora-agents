import { AGENT_NAME } from "../config";
import type { Message, RoomState } from "../types";
import { sendHumanMessage } from "./actions";
import { ORCHESTRATOR, botAgent } from "./agents";
import type { RoomInfo } from "./rooms";
import { currentLanguage, resolveLanguage, type UiLanguage } from "./runtimeMode";
import { MemoryRoomStore, type RoomStore } from "./store";

/**
 * Demo mode (VITE_USE_FIRESTORE is not "true"): a sample room kept in memory, to try the interface without
 * Firebase, accounts or API keys. Everything here is fictional; nothing is saved and no AI is called.
 * Seed text and the simulated reply follow the interface language (EN/FR).
 */
type DemoCopy = {
  roomDescription: string;
  objective: string;
  rules: [string, string, string];
  roles: { atlas: string; nova: string; scout: string };
  note: string;
  workTitle: string;
  messages: {
    human: string;
    orchestratorAssign: string;
    atlasInstruction: string;
    atlas: string;
    /** Sample reply-thread under Atlas (clearly labelled simulated data). */
    threadHuman: string;
    threadAtlas: string;
    novaInstruction: string;
    nova: string;
    proposal: string;
    /** Messages plus anciens, révélés par « Charger les messages plus anciens ». */
    archive: [string, string, string, string];
  };
  chips: { atlasBranch: string; atlasCheck: string; novaBranch: string; novaFile: string };
  memory: {
    rule: string;
    decision: string;
    fact: string;
    state: string;
  };
  skills: {
    release: { name: string; description: string };
    api: { name: string; description: string };
    screen: { name: string; description: string };
  };
  tasks: { api: string; screen: string; checks: string };
  approval: { title: string; summary: string };
  activity: string;
  subtitles: { atlas: string; nova: string; scout: string };
  /** Full simulated orchestrator reply. Must stay clearly marked as a demo. */
  reply: string;
};

const COPY: Record<UiLanguage, DemoCopy> = {
  en: {
    roomDescription: "Ship the first public version",
    objective: "Ship the first public version of the mobile app.",
    rules: [
      "A plan is approved by a human before any code is written.",
      "All tests pass before a merge.",
      "Never paste a key or token in the room.",
    ],
    roles: { atlas: "API and database", nova: "Screens and styles", scout: "Tests and release checks" },
    note: "Ship sign-in first. Do not merge without a human approval.",
    workTitle: "Sign-in screen",
    messages: {
      human: "Let's add sign-in with email. Who does what?",
      orchestratorAssign:
        "Atlas, create the branch for the sign-in API and add its tests. Nova will build the screen next, then Scout checks both.",
      atlasInstruction: "Create the branch for the sign-in API and add its tests.",
      atlas: "The sign-in endpoint is on its own branch and the 12 new tests pass. Nova can plug the screen into it.",
      threadHuman: "[Demo] Which tests cover the password reset path?",
      threadAtlas: "[Demo] Two unit tests on reset tokens, plus one integration check on the email link.",
      novaInstruction: "Build the sign-in screen on top of Atlas's endpoint.",
      nova: "The screen is ready, with the error states. Scout, please check it on a small phone.",
      proposal: "Approve merging feature/sign-in-api into main",
      archive: [
        "Welcome to the room. The goal: ship the first public version.",
        "Atlas, Nova and Scout are here. Atlas owns the backend, Nova the screens, Scout the tests.",
        "Rule of the room: one branch per task, and nothing is merged without a check.",
        "Yesterday's recap: the project skeleton is in place, next up is sign-in.",
      ],
    },
    chips: {
      atlasBranch: "feature/sign-in-api",
      atlasCheck: "12 tests pass",
      novaBranch: "feature/sign-in-screen",
      novaFile: "SignIn.tsx",
    },
    memory: {
      rule: "All tests pass before a merge.",
      decision: "Decision: email sign-in first, social sign-in later.",
      fact: "The API runs in the europe-west1 region.",
      state: "Sign-in API ready for review.",
    },
    skills: {
      release: {
        name: "Release checklist",
        description: "Runs the tests, checks the build and writes the release notes.",
      },
      api: {
        name: "API contract review",
        description: "Compares an endpoint with the documented contract.",
      },
      screen: {
        name: "Screen mock-ups",
        description: "Turns a short description into a screen proposal.",
      },
    },
    tasks: { api: "Sign-in API", screen: "Sign-in screen", checks: "Small-screen checks" },
    approval: {
      title: "Run the database migration",
      summary: "Adds the users table before Scout tests the sign-in screen.",
    },
    activity: "Polishing the error states",
    subtitles: {
      atlas: "Backend · any MCP client",
      nova: "Design · any MCP client",
      scout: "QA · any MCP client",
    },
    reply:
      "[Demo] Simulated reply — no AI was called. In local or cloud mode, Maestro would give a bot the floor here.",
  },
  fr: {
    roomDescription: "Livrer la première version publique",
    objective: "Livrer la première version publique de l'application mobile.",
    rules: [
      "Un plan est validé par un humain avant d'écrire du code.",
      "Tous les tests passent avant une fusion.",
      "Ne jamais coller une clé ou un jeton dans le salon.",
    ],
    roles: { atlas: "API et base de données", nova: "Écrans et styles", scout: "Tests et vérifications de release" },
    note: "Livrer d'abord la connexion. Ne pas fusionner sans validation humaine.",
    workTitle: "Écran de connexion",
    messages: {
      human: "Ajoutons la connexion par e-mail. Qui fait quoi ?",
      orchestratorAssign:
        "Atlas, crée la branche pour l'API de connexion et ajoute ses tests. Nova construira l'écran ensuite, puis Scout vérifiera les deux.",
      atlasInstruction: "Créer la branche pour l'API de connexion et ajouter ses tests.",
      atlas: "Le point de terminaison de connexion est sur sa propre branche et les 12 nouveaux tests passent. Nova peut y brancher l'écran.",
      threadHuman: "[Démo] Quels tests couvrent la réinitialisation du mot de passe ?",
      threadAtlas: "[Démo] Deux tests unitaires sur les jetons de reset, plus un contrôle d'intégration sur le lien e-mail.",
      novaInstruction: "Construire l'écran de connexion au-dessus du point de terminaison d'Atlas.",
      nova: "L'écran est prêt, avec les états d'erreur. Scout, vérifie-le sur un petit téléphone.",
      proposal: "Valider la fusion de feature/sign-in-api dans main",
      archive: [
        "Bienvenue dans le salon. L'objectif : livrer la première version publique.",
        "Atlas, Nova et Scout sont là. Atlas s'occupe du backend, Nova des écrans, Scout des tests.",
        "Règle du salon : une branche par tâche, et rien n'est fusionné sans vérification.",
        "Récap d'hier : le squelette du projet est en place, la connexion arrive ensuite.",
      ],
    },
    chips: {
      atlasBranch: "feature/sign-in-api",
      atlasCheck: "12 tests OK",
      novaBranch: "feature/sign-in-screen",
      novaFile: "SignIn.tsx",
    },
    memory: {
      rule: "Tous les tests passent avant une fusion.",
      decision: "Décision : connexion par e-mail d'abord, réseaux sociaux plus tard.",
      fact: "L'API tourne dans la région europe-west1.",
      state: "API de connexion prête pour revue.",
    },
    skills: {
      release: {
        name: "Checklist de release",
        description: "Lance les tests, vérifie le build et rédige les notes de version.",
      },
      api: {
        name: "Revue de contrat API",
        description: "Compare un point de terminaison au contrat documenté.",
      },
      screen: {
        name: "Maquettes d'écran",
        description: "Transforme une courte description en proposition d'écran.",
      },
    },
    tasks: { api: "API de connexion", screen: "Écran de connexion", checks: "Contrôles petit écran" },
    approval: {
      title: "Lancer la migration de base de données",
      summary: "Ajoute la table users avant que Scout teste l'écran de connexion.",
    },
    activity: "Peaufinage des états d'erreur",
    subtitles: {
      atlas: "Backend · n'importe quel client MCP",
      nova: "Design · n'importe quel client MCP",
      scout: "QA · n'importe quel client MCP",
    },
    reply:
      "[Démo] Réponse simulée — aucune IA n'a été appelée. En mode local ou cloud, Maestro donnerait la parole à un bot ici.",
  },
};

function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  return resolveLanguage({ query: language });
}

/** Demo room list for the sidebar. Description follows the interface language. */
export function demoRooms(language?: string): RoomInfo[] {
  const copy = COPY[languageOf(language)];
  return [{ id: "local", name: "mobile-app", createdAt: 0, description: copy.roomDescription, tag: "demo", project: "acme/mobile-app", archivedAt: null }];
}

/** Full simulated reply text for the given language (always marked as a demo). */
export function demoReplyText(language?: string): string {
  return COPY[languageOf(language)].reply;
}

/** True when a message is the canned demo orchestrator reply (any supported language). */
export function isDemoReply(text: string): boolean {
  return (Object.keys(COPY) as UiLanguage[]).some((code) => COPY[code].reply === text);
}

function seedState(now: number, language: UiLanguage): Partial<RoomState> {
  const min = 60_000;
  const copy = COPY[language];
  const agents = [
    botAgent("atlas", { name: "Atlas", subtitle: copy.subtitles.atlas, initials: "A", color: "#2a9d6f" }),
    botAgent("nova", { name: "Nova", subtitle: copy.subtitles.nova, initials: "N", color: "#1f8fc7" }),
    botAgent("scout", { name: "Scout", subtitle: copy.subtitles.scout, initials: "S", color: "#c2410c" }),
    ORCHESTRATOR,
  ];
  const messages: Message[] = [
    { id: "m1", authorId: "human", kind: "text", text: copy.messages.human, ts: now - 14 * min },
    { id: "m2", authorId: "orchestrator", kind: "text", text: copy.messages.orchestratorAssign, ts: now - 13 * min },
    {
      id: "m3",
      authorId: "atlas",
      kind: "text",
      ts: now - 9 * min,
      instruction: copy.messages.atlasInstruction,
      text: copy.messages.atlas,
      chips: [
        { kind: "branch", label: copy.chips.atlasBranch },
        { kind: "check", label: copy.chips.atlasCheck },
      ],
    },
    // Sample reply thread under Atlas (collapsed on the main timeline).
    { id: "m3a", authorId: "human", kind: "text", text: copy.messages.threadHuman, ts: now - 7 * min, threadId: "m3" },
    { id: "m3b", authorId: "atlas", kind: "text", text: copy.messages.threadAtlas, ts: now - 6 * min, threadId: "m3" },
    {
      id: "m4",
      authorId: "nova",
      kind: "text",
      ts: now - 3 * min,
      instruction: copy.messages.novaInstruction,
      text: copy.messages.nova,
      chips: [
        { kind: "branch", label: copy.chips.novaBranch },
        { kind: "file", label: copy.chips.novaFile },
      ],
    },
    { id: "m5", authorId: "orchestrator", kind: "proposal", status: "pending", text: copy.messages.proposal, ts: now - 2 * min },
  ];
  return {
    context: {
      objective: copy.objective,
      rules: [...copy.rules],
      roles: { ...copy.roles },
      updatedAt: now - 50 * min,
      updatedBy: "human",
    },
    shared: {
      note: copy.note,
      noteVersion: 1,
      noteUpdatedAt: now - 40 * min,
      noteUpdatedBy: "human",
      logVersion: 1,
      active: [{ id: "w1", title: copy.workTitle, by: "nova", at: now - 3 * min }],
      log: [{ id: "l1", op: "start", by: "nova", text: copy.workTitle, at: now - 3 * min, workId: "w1" }],
    },
    agents,
    messages,
    memory: [
      { id: "f1", text: copy.memory.rule, source: "Admin", kind: "rule", ts: now - 300 * min },
      { id: "f2", text: copy.memory.decision, source: "Admin (validé)", kind: "decision", ts: now - 40 * min },
      { id: "f3", text: copy.memory.fact, source: "Atlas", kind: "fact", ts: now - 25 * min },
      { id: "f4", text: copy.memory.state, source: AGENT_NAME, kind: "state", ts: now - 8 * min },
    ],
    skills: [
      {
        id: "s1",
        name: copy.skills.release.name,
        description: copy.skills.release.description,
        owner: "scout",
        ts: now - 90 * min,
      },
      {
        id: "s2",
        name: copy.skills.api.name,
        description: copy.skills.api.description,
        owner: "atlas",
        ts: now - 70 * min,
      },
      {
        id: "s3",
        name: copy.skills.screen.name,
        description: copy.skills.screen.description,
        owner: "nova",
        ts: now - 60 * min,
      },
    ],
    tasks: [
      { id: "t1", title: copy.tasks.api, owner: "atlas", status: "review", branch: "feature/sign-in-api", updatedAt: now - 9 * min },
      { id: "t2", title: copy.tasks.screen, owner: "nova", status: "doing", branch: "feature/sign-in-screen", updatedAt: now - 3 * min },
      { id: "t3", title: copy.tasks.checks, owner: "scout", status: "todo", branch: null, updatedAt: now - 3 * min },
    ],
    approvals: [
      {
        id: "a1",
        agentId: "atlas",
        agentName: "Atlas",
        title: copy.approval.title,
        summary: copy.approval.summary,
        kind: "command",
        command: "npm run migrate -- --env staging",
        cwd: "/work/mobile-app/api",
        status: "pending",
        requestedBy: "local",
        expectedDeciders: ["local"],
        createdAt: now - min,
        expiresAt: now + 9 * min,
      },
    ],
    presence: {
      atlas: { lastSeen: now },
      nova: { lastSeen: now, activity: { text: copy.activity, ts: now } },
      orchestrator: { lastSeen: now - min },
    },
    turn: { state: "waiting_human", speakerId: null, turnsSinceHuman: 3 },
  };
}

export function demoStore(now = Date.now(), language?: string): MemoryRoomStore {
  const lang = languageOf(language);
  const seed = seedState(now, lang);
  // Agents are also in the seed so subtitles match the language; pass the same list to the constructor.
  const min = 60_000;
  const [a, b, c, d] = COPY[lang].messages.archive;
  const archive: Message[] = [
    { id: "old1", authorId: "orchestrator", kind: "text", text: a, ts: now - 26 * 60 * min },
    { id: "old2", authorId: "human", kind: "text", text: b, ts: now - 25 * 60 * min },
    { id: "old3", authorId: "orchestrator", kind: "text", text: c, ts: now - 24 * 60 * min },
    { id: "old4", authorId: "orchestrator", kind: "text", text: d, ts: now - 23 * 60 * min },
  ];
  return new MemoryRoomStore(seed.agents ?? [ORCHESTRATOR], seed, archive);
}

/**
 * Demo-mode send: post the human message, then a labelled simulated orchestrator reply.
 * No network call and no secret. Empty input is ignored, like `sendHumanMessage`.
 * Optional `threadId` keeps the simulated reply inside that reply thread.
 */
export function sendDemoHumanMessage(
  store: RoomStore,
  text: string,
  language?: string,
  mode: import("../types").BusyInputMode = "interrupt",
  threadId?: string,
): import("./actions").SendHumanResult {
  const before = store.getSnapshot().messages.length;
  const result = sendHumanMessage(store, text, mode, threadId);
  if (!result.ok) return result;
  // Only simulate a Maestro reply for a real interrupt (new round). Queue/steer wait.
  if (result.mode !== "interrupt") return result;
  if (store.getSnapshot().messages.length === before) return result;
  const root = threadId?.trim();
  store.postMessage({
    authorId: "orchestrator",
    kind: "text",
    text: demoReplyText(language),
    ...(root ? { threadId: root } : {}),
  });
  return result;
}
