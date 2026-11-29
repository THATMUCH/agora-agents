/**
 * Portions derived from free4chat (https://github.com/i365dev/free4chat).
 * Original path: app/src/common/agentMentions.ts
 * Copyright (c) 2021 Dawei Ma, MIT License.
 *
 * Adapted for Agora: a mention matches regardless of case, and it may sit
 * against punctuation, as long as it does not cut a word. The targeted bot
 * is the id recorded by the picker. A typed @name is not enough to choose
 * between two bots that share that name.
 */

export interface AgentMentionCandidate {
  id: string;
  name: string;
}

export interface SelectedAgentMention {
  id: string;
  name: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `text` contains @name as a whole mention, not as a prefix or an email. */
function hasCompleteMention(text: string, name: string): boolean {
  if (!name) return false;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`, "iu");
  return pattern.test(text);
}

export function resolveAgentTargetIds(text: string, connectedAgents: AgentMentionCandidate[], selectedAgents: SelectedAgentMention[]): string[] {
  const targets = new Set<string>();
  const completeMentions = connectedAgents.filter((agent) => hasCompleteMention(text, agent.name));

  for (const selected of selectedAgents) {
    if (hasCompleteMention(text, selected.name)) targets.add(selected.id);
  }

  const mentionedNames = new Set(completeMentions.map((agent) => agent.name.toLowerCase()));
  for (const name of mentionedNames) {
    const matches = completeMentions.filter((agent) => agent.name.toLowerCase() === name);
    if (matches.length === 1) targets.add(matches[0].id);
  }

  return [...targets];
}

/**
 * The visible @name is presentation only. The picker records bot ids in
 * `selectedAgents`; those ids are the targets, and only while the typed
 * mention is still complete.
 */
export function resolveSelectedAgentTargetIds(text: string, selectedAgents: SelectedAgentMention[]): string[] {
  return selectedAgents.filter((selected) => hasCompleteMention(text, selected.name)).map((selected) => selected.id);
}

/** Ids stored on a message. Anything that is not a non-empty string is dropped. */
export function readMessageTargets(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = raw.filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length > 0 ? ids : undefined;
}
