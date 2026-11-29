import { HUMAN_NAME } from "../config";
import { MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME } from "../data/skills";
import type { Agent, Skill } from "../types";

/** Propriétaire « humain » dans les données (`Skill.owner === "human"`). */
export const HUMAN_OWNER = "human";
export const HUMAN_LABEL = HUMAN_NAME;

/** Filtre « tous les propriétaires » dans l'interface. */
export const ALL_OWNERS = "all";

export type SkillSort = "recent" | "alpha" | "owner";

export interface OwnerOption {
  id: string;
  label: string;
}

export interface SkillDraft {
  name: string;
  description: string;
  owner: string;
}

export interface SkillErrors {
  name?: string;
  description?: string;
  owner?: string;
}

/** Texte comparable : minuscules, accents retirés, espaces resserrés (recherche et doublons). */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/** Propriétaires possibles d'une skill : Admin d'abord, puis les agents du salon (dans l'ordre reçu). */
export function ownerOptions(agents: Agent[]): OwnerOption[] {
  const options: OwnerOption[] = [{ id: HUMAN_OWNER, label: HUMAN_LABEL }];
  for (const agent of agents) {
    // Maestro anime le salon : elle ne détient pas de skills (seuls Admin et les bots en détiennent).
    if ((agent.mode === "mcp" || agent.mode === "api") && agent.id !== HUMAN_OWNER && !options.some((o) => o.id === agent.id)) {
      options.push({ id: agent.id, label: agent.name });
    }
  }
  return options;
}

/** Nom affiché d'un propriétaire ; un identifiant inconnu est montré tel quel (aucune donnée inventée). */
export function ownerLabel(owner: string, agents: Agent[]): string {
  if (owner === HUMAN_OWNER) return HUMAN_LABEL;
  return agents.find((a) => a.id === owner)?.name ?? owner;
}

/** Un propriétaire est valide s'il s'agit de Admin ou d'un agent du salon. */
export function isKnownOwner(owner: string, agents: Agent[]): boolean {
  return owner === HUMAN_OWNER || agents.some((a) => (a.mode === "mcp" || a.mode === "api") && a.id === owner);
}

/** Cibles de transfert d'une skill : tous les propriétaires connus sauf l'actuel. */
export function transferTargets(skill: Skill, agents: Agent[]): OwnerOption[] {
  return ownerOptions(agents).filter((o) => o.id !== skill.owner);
}

/**
 * Valide un brouillon avant l'appel au store (mêmes bornes que `cleanSkill`).
 * Un doublon = même nom normalisé chez le même propriétaire (`excludeId` pour la modification).
 */
export function validateSkillDraft(
  draft: SkillDraft,
  agents: Agent[],
  existing: Skill[],
  excludeId?: string,
): SkillErrors {
  const errors: SkillErrors = {};
  const name = draft.name.trim().replace(/\s+/g, " ");
  if (!name) {
    errors.name = "Le nom de la skill est obligatoire.";
  } else if (name.length > MAX_SKILL_NAME) {
    errors.name = `Le nom est limité à ${MAX_SKILL_NAME} caractères.`;
  } else if (
    existing.some(
      (s) => s.id !== excludeId && s.owner === draft.owner && normalizeText(s.name) === normalizeText(name),
    )
  ) {
    errors.name = "Ce propriétaire a déjà une skill avec ce nom.";
  }
  if (draft.description.trim().length > MAX_SKILL_DESCRIPTION) {
    errors.description = `La description est limitée à ${MAX_SKILL_DESCRIPTION} caractères.`;
  }
  if (!draft.owner) {
    errors.owner = "Choisis un propriétaire.";
  } else if (!isKnownOwner(draft.owner, agents)) {
    errors.owner = "Ce propriétaire n'est pas dans le salon.";
  }
  return errors;
}

export const hasErrors = (errors: SkillErrors): boolean => Object.keys(errors).length > 0;

export interface SkillFilter {
  /** Recherche libre sur le nom, la description et le nom du propriétaire. */
  query: string;
  /** `ALL_OWNERS` ou l'identifiant d'un propriétaire. */
  owner: string;
}

/** Filtre les skills (propriétaire + recherche insensible aux accents et à la casse). Ne modifie pas la liste d'entrée. */
export function filterSkills(skills: Skill[], agents: Agent[], filter: SkillFilter): Skill[] {
  const query = normalizeText(filter.query);
  return skills.filter((skill) => {
    if (filter.owner !== ALL_OWNERS && skill.owner !== filter.owner) return false;
    if (!query) return true;
    const haystack = normalizeText(`${skill.name} ${skill.description} ${ownerLabel(skill.owner, agents)}`);
    return query.split(" ").every((word) => haystack.includes(word));
  });
}

/** Trie une copie de la liste : récentes d'abord, ordre alphabétique, ou par propriétaire puis nom. */
export function sortSkills(skills: Skill[], agents: Agent[], sort: SkillSort): Skill[] {
  const byName = (a: Skill, b: Skill) => normalizeText(a.name).localeCompare(normalizeText(b.name), "fr");
  const sorted = [...skills];
  if (sort === "alpha") sorted.sort(byName);
  else if (sort === "owner")
    sorted.sort(
      (a, b) =>
        normalizeText(ownerLabel(a.owner, agents)).localeCompare(normalizeText(ownerLabel(b.owner, agents)), "fr") ||
        byName(a, b),
    );
  else sorted.sort((a, b) => b.ts - a.ts || byName(a, b));
  return sorted;
}

/** Nombre de skills par propriétaire (pour les libellés du filtre). */
export function countByOwner(skills: Skill[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const skill of skills) counts[skill.owner] = (counts[skill.owner] ?? 0) + 1;
  return counts;
}
