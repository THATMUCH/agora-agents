/**
 * Built-in room templates. Each template is a validated RoomSetup for one
 * language. Community additions: see docs/ROOM-SETUP.md.
 */
import type { UiLanguage } from "./uiLanguage";
import {
  ROOM_SETUP_FORMAT,
  ROOM_SETUP_VERSION,
  parseRoomSetup,
  type RoomSetup,
  type RoleSlot,
  type SetupRoutine,
  type SetupSkill,
} from "./roomSetup";

export type RoomTemplateId = "code-review" | "research-summary" | "decision-approvals";

export interface RoomTemplateMeta {
  id: RoomTemplateId;
  /** Short title in the creation UI. */
  title: Record<UiLanguage, string>;
  /** One-line pitch. */
  blurb: Record<UiLanguage, string>;
}

type TemplateBody = {
  name: string;
  description: string;
  tag: string;
  objective: string;
  rules: string[];
  roles: RoleSlot[];
  skills: SetupSkill[];
  note: string;
  routines: SetupRoutine[];
};

function setupOf(body: TemplateBody): RoomSetup {
  return {
    format: ROOM_SETUP_FORMAT,
    version: ROOM_SETUP_VERSION,
    name: body.name,
    description: body.description,
    tag: body.tag,
    objective: body.objective,
    rules: body.rules,
    roles: body.roles,
    skills: body.skills,
    note: body.note,
    routines: body.routines,
  };
}

const CODE_REVIEW: Record<UiLanguage, TemplateBody> = {
  en: {
    name: "code-review",
    description: "Review a change before merge",
    tag: "review",
    objective: "Review the proposed change, list risks, and recommend merge or further work.",
    rules: [
      "A human decides merge; bots only recommend.",
      "Every finding cites a file or test.",
      "Never paste a key or token in the room.",
    ],
    roles: [
      { id: "author", label: "Author", description: "Explains the change and answers questions." },
      { id: "reviewer", label: "Reviewer", description: "Reads the diff and lists risks." },
      { id: "tester", label: "Tester", description: "Checks tests and edge cases." },
    ],
    skills: [
      {
        name: "Diff summary",
        description: "Summarises a pull request in a short risk-focused note.",
        ownerRole: "reviewer",
      },
      {
        name: "Test checklist",
        description: "Builds a checklist of tests to run before merge.",
        ownerRole: "tester",
      },
    ],
    note: "Goal: a clear recommend / hold decision. Put the PR link in this note (no credentials in the URL).",
    routines: [
      {
        name: "Morning review ping",
        prompt: "Summarise open review findings and what still blocks merge.",
        botRole: "reviewer",
        trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" },
      },
    ],
  },
  fr: {
    name: "revue-de-code",
    description: "Revoir un changement avant fusion",
    tag: "revue",
    objective: "Revoir le changement proposé, lister les risques, et recommander la fusion ou du travail supplémentaire.",
    rules: [
      "Un humain décide de la fusion ; les bots ne font que recommander.",
      "Chaque constat cite un fichier ou un test.",
      "Ne jamais coller une clé ou un jeton dans le salon.",
    ],
    roles: [
      { id: "author", label: "Auteur", description: "Explique le changement et répond aux questions." },
      { id: "reviewer", label: "Relecteur", description: "Lit le diff et liste les risques." },
      { id: "tester", label: "Testeur", description: "Vérifie les tests et les cas limites." },
    ],
    skills: [
      {
        name: "Résumé de diff",
        description: "Résume une pull request en une note courte centrée sur les risques.",
        ownerRole: "reviewer",
      },
      {
        name: "Checklist de tests",
        description: "Dresse la liste des tests à lancer avant une fusion.",
        ownerRole: "tester",
      },
    ],
    note: "But : une décision claire recommander / attendre. Mets le lien de la PR dans cette note (sans identifiants dans l'URL).",
    routines: [
      {
        name: "Ping revue du matin",
        prompt: "Résume les constats ouverts et ce qui bloque encore la fusion.",
        botRole: "reviewer",
        trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" },
      },
    ],
  },
};

const RESEARCH: Record<UiLanguage, TemplateBody> = {
  en: {
    name: "research",
    description: "Research a topic and write a short brief",
    tag: "research",
    objective: "Gather sources, compare claims, and deliver a short brief a human can act on.",
    rules: [
      "Cite every non-obvious claim.",
      "Separate facts from opinions.",
      "Never paste a key or token in the room.",
    ],
    roles: [
      { id: "researcher", label: "Researcher", description: "Finds sources and extracts claims." },
      { id: "analyst", label: "Analyst", description: "Compares sources and flags conflicts." },
      { id: "writer", label: "Writer", description: "Turns the notes into a short brief." },
    ],
    skills: [
      {
        name: "Source card",
        description: "Turns a URL or title into a one-paragraph source card with bias notes.",
        ownerRole: "researcher",
      },
      {
        name: "Conflict table",
        description: "Lists where sources disagree and why it matters.",
        ownerRole: "analyst",
      },
      {
        name: "Executive brief",
        description: "Writes a one-page brief with a recommendation.",
        ownerRole: "writer",
      },
    ],
    note: "Topic: (fill in). Audience: (fill in). Deadline: (fill in).",
    routines: [],
  },
  fr: {
    name: "recherche",
    description: "Rechercher un sujet et rédiger une note courte",
    tag: "recherche",
    objective: "Rassembler des sources, comparer les affirmations, et livrer une note courte dont un humain peut se servir.",
    rules: [
      "Citer chaque affirmation non évidente.",
      "Séparer les faits des opinions.",
      "Ne jamais coller une clé ou un jeton dans le salon.",
    ],
    roles: [
      { id: "researcher", label: "Chercheur", description: "Trouve des sources et en extrait les affirmations." },
      { id: "analyst", label: "Analyste", description: "Compare les sources et signale les conflits." },
      { id: "writer", label: "Rédacteur", description: "Transforme les notes en une brève." },
    ],
    skills: [
      {
        name: "Fiche source",
        description: "Transforme une URL ou un titre en fiche source d'un paragraphe, avec biais.",
        ownerRole: "researcher",
      },
      {
        name: "Tableau des conflits",
        description: "Liste les désaccords entre sources et pourquoi ils comptent.",
        ownerRole: "analyst",
      },
      {
        name: "Note exécutive",
        description: "Rédige une note d'une page avec une recommandation.",
        ownerRole: "writer",
      },
    ],
    note: "Sujet : (à remplir). Public : (à remplir). Échéance : (à remplir).",
    routines: [],
  },
};

const DECISION: Record<UiLanguage, TemplateBody> = {
  en: {
    name: "decision",
    description: "Reach a decision with human approvals",
    tag: "decision",
    objective: "Frame options, surface risks, and leave a clear recommendation for a human to approve.",
    rules: [
      "Risky actions need a human approval card.",
      "Bots propose; they never approve their own cards.",
      "Never paste a key or token in the room.",
    ],
    roles: [
      { id: "facilitator", label: "Facilitator", description: "Keeps the discussion on the decision." },
      { id: "advocate", label: "Advocate", description: "Makes the strongest case for an option." },
      { id: "sceptic", label: "Sceptic", description: "Stress-tests assumptions and risks." },
    ],
    skills: [
      {
        name: "Options canvas",
        description: "Lists options with pros, cons and unknowns.",
        ownerRole: "facilitator",
      },
      {
        name: "Risk register",
        description: "Captures risks, likelihood and mitigation.",
        ownerRole: "sceptic",
      },
    ],
    note: "Decision to make: (fill in). Options on the table: (fill in). Deadline: (fill in).",
    routines: [
      {
        name: "Decision standup",
        prompt: "List open options, blocking questions, and whether a human approval is ready.",
        botRole: "facilitator",
        trigger: { type: "schedule", cron: "0 10 * * 1-5", timezone: "UTC" },
      },
    ],
  },
  fr: {
    name: "decision",
    description: "Prendre une décision avec validations humaines",
    tag: "decision",
    objective: "Cadre les options, fait ressortir les risques, et laisse une recommandation claire à valider par un humain.",
    rules: [
      "Les actions risquées passent par une carte de validation humaine.",
      "Les bots proposent ; ils ne valident jamais leurs propres cartes.",
      "Ne jamais coller une clé ou un jeton dans le salon.",
    ],
    roles: [
      { id: "facilitator", label: "Facilitateur", description: "Garde la discussion sur la décision." },
      { id: "advocate", label: "Avocat", description: "Défend au mieux une option." },
      { id: "sceptic", label: "Sceptique", description: "Met à l'épreuve les hypothèses et les risques." },
    ],
    skills: [
      {
        name: "Canevas des options",
        description: "Liste les options avec pour, contre et inconnues.",
        ownerRole: "facilitator",
      },
      {
        name: "Registre des risques",
        description: "Capture les risques, leur probabilité et les parades.",
        ownerRole: "sceptic",
      },
    ],
    note: "Décision à prendre : (à remplir). Options sur la table : (à remplir). Échéance : (à remplir).",
    routines: [
      {
        name: "Standup décision",
        prompt: "Liste les options ouvertes, les questions bloquantes, et si une validation humaine est prête.",
        botRole: "facilitator",
        trigger: { type: "schedule", cron: "0 10 * * 1-5", timezone: "UTC" },
      },
    ],
  },
};

const BODIES: Record<RoomTemplateId, Record<UiLanguage, TemplateBody>> = {
  "code-review": CODE_REVIEW,
  "research-summary": RESEARCH,
  "decision-approvals": DECISION,
};

export const ROOM_TEMPLATE_META: RoomTemplateMeta[] = [
  {
    id: "code-review",
    title: { en: "Code review", fr: "Revue de code" },
    blurb: {
      en: "Author, reviewer and tester for a change before merge.",
      fr: "Auteur, relecteur et testeur pour un changement avant fusion.",
    },
  },
  {
    id: "research-summary",
    title: { en: "Research and summary", fr: "Recherche et synthèse" },
    blurb: {
      en: "Researcher, analyst and writer for a short brief.",
      fr: "Chercheur, analyste et rédacteur pour une note courte.",
    },
  },
  {
    id: "decision-approvals",
    title: { en: "Decision with approvals", fr: "Décision avec validations" },
    blurb: {
      en: "Facilitator, advocate and sceptic; humans keep the final say.",
      fr: "Facilitateur, avocat et sceptique ; l'humain tranche.",
    },
  },
];

export const ROOM_TEMPLATE_IDS = ROOM_TEMPLATE_META.map((t) => t.id);

/** Return a deep copy of a built-in template for the given language. */
export function roomTemplate(id: RoomTemplateId, language: UiLanguage): RoomSetup {
  const body = BODIES[id]?.[language];
  if (!body) throw new Error(`Unknown template ${id}/${language}`);
  return structuredClone(setupOf(body));
}

/** All built-in templates for one language (deep copies). */
export function allRoomTemplates(language: UiLanguage): { id: RoomTemplateId; setup: RoomSetup }[] {
  return ROOM_TEMPLATE_IDS.map((id) => ({ id, setup: roomTemplate(id, language) }));
}

/** Validate every built-in template with the same parser as hand-made imports. */
export function assertTemplatesValid(language: UiLanguage): void {
  for (const { id, setup } of allRoomTemplates(language)) {
    const parsed = parseRoomSetup(JSON.stringify(setup));
    if (!parsed.ok) throw new Error(`Template ${id}/${language}: ${parsed.error}`);
  }
}
