import { AGENT_NAME, HUMAN_NAME } from "../config";
import type { Agent, MemoryFact } from "../types";
import { normalizeText } from "./skillsLogic";

/** Même borne que le panneau « Mémoire partagée » (`SidePanel`). */
export const MAX_FACT_TEXT = 600;

/** Filtre « toutes catégories » / « tous les auteurs ». */
export const ALL_AUTHORS = "all";

/**
 * Catégorie d'auteur d'un fait. `MemoryFact.source` est un nom affiché (« Admin », « Admin (validé) »,
 * « Maestro », nom du bot via MCP), pas un identifiant : un nom inconnu (bot retiré ou renommé depuis)
 * reste « autre » plutôt que d'être attribué à tort à un bot.
 */
export type AuthorCategory = "human" | "orchestrator" | "bot" | "other";

export const CATEGORY_LABELS: Record<AuthorCategory, string> = {
  human: HUMAN_NAME,
  orchestrator: AGENT_NAME,
  bot: "Bots",
  other: "Autres auteurs",
};

const CATEGORY_ORDER: AuthorCategory[] = ["human", "orchestrator", "bot", "other"];

export function authorCategory(source: string, agents: Agent[]): AuthorCategory {
  const normalized = normalizeText(source);
  const human = normalizeText(HUMAN_NAME);
  if (normalized === human || normalized.startsWith(`${human} (`)) return "human";
  if (normalized === normalizeText(AGENT_NAME) || normalized === "orchestrator") return "orchestrator";
  if (agents.some((a) => (a.mode === "mcp" || a.mode === "api") && normalizeText(a.name) === normalized)) return "bot";
  return "other";
}

export interface SourceOption {
  source: string;
  category: AuthorCategory;
  count: number;
}

/** Auteurs réellement présents dans la mémoire, avec leur catégorie et leur nombre de faits. */
export function distinctSources(facts: MemoryFact[], agents: Agent[]): SourceOption[] {
  const bySource = new Map<string, SourceOption>();
  for (const fact of facts) {
    const existing = bySource.get(fact.source);
    if (existing) existing.count += 1;
    else bySource.set(fact.source, { source: fact.source, category: authorCategory(fact.source, agents), count: 1 });
  }
  return [...bySource.values()].sort(
    (a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || normalizeText(a.source).localeCompare(normalizeText(b.source), "fr"),
  );
}

/** Nombre de faits par catégorie d'auteur (pour les libellés du filtre). */
export function countByCategory(facts: MemoryFact[], agents: Agent[]): Record<AuthorCategory, number> {
  const counts: Record<AuthorCategory, number> = { human: 0, orchestrator: 0, bot: 0, other: 0 };
  for (const fact of facts) counts[authorCategory(fact.source, agents)] += 1;
  return counts;
}

export interface MemoryFilter {
  /** Recherche libre sur le texte et l'auteur, insensible aux accents et à la casse. */
  query: string;
  /** `ALL_AUTHORS` ou une catégorie (`human`, `orchestrator`, `bot`, `other`). */
  category: string;
  /** `ALL_AUTHORS` ou le nom d'auteur exact (`MemoryFact.source`). */
  source: string;
}

/** Filtre les faits. Ne modifie pas la liste d'entrée. */
export function filterFacts(facts: MemoryFact[], agents: Agent[], filter: MemoryFilter): MemoryFact[] {
  const query = normalizeText(filter.query);
  return facts.filter((fact) => {
    if (filter.category !== ALL_AUTHORS && authorCategory(fact.source, agents) !== filter.category) return false;
    if (filter.source !== ALL_AUTHORS && fact.source !== filter.source) return false;
    if (!query) return true;
    const haystack = normalizeText(`${fact.text} ${fact.source}`);
    return query.split(" ").every((word) => haystack.includes(word));
  });
}

export type MemorySort = "recent" | "oldest" | "author";

/** Trie une copie de la liste : récents d'abord, anciens d'abord, ou par auteur puis récents. */
export function sortFacts(facts: MemoryFact[], sort: MemorySort): MemoryFact[] {
  const sorted = [...facts];
  if (sort === "oldest") sorted.sort((a, b) => a.ts - b.ts);
  else if (sort === "author") sorted.sort((a, b) => normalizeText(a.source).localeCompare(normalizeText(b.source), "fr") || b.ts - a.ts);
  else sorted.sort((a, b) => b.ts - a.ts);
  return sorted;
}

/** Date lisible en français ; `ts` vaut 0 tant que le serveur n'a pas horodaté le fait. */
export function formatFactDate(ts: number): string {
  if (!ts) return "date inconnue";
  return new Date(ts).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
}

/** Export Markdown des faits donnés (dans l'ordre reçu : appliquer `sortFacts` avant si besoin). */
export function formatMemoryExport(facts: MemoryFact[], roomName: string, exportedAt: number): string {
  const header = `# Mémoire partagée — #${roomName}\n\nExportée le ${formatFactDate(exportedAt)} · ${facts.length} fait${facts.length > 1 ? "s" : ""}\n`;
  if (facts.length === 0) return `${header}\nAucun fait à exporter.\n`;
  const lines = facts.map((f) => `- ${f.text.replace(/\s*\n\s*/g, " ")} (déposé par ${f.source}, ${formatFactDate(f.ts)})`);
  return `${header}\n${lines.join("\n")}\n`;
}

/** Nom de fichier de l'export : `memoire-<salon>.md`, sans accents ni espaces. */
export function exportFileName(roomName: string): string {
  const slug = normalizeText(roomName)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `memoire-${slug || "salon"}.md`;
}
