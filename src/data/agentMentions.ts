/**
 * Portions derived from free4chat (https://github.com/i365dev/free4chat).
 * Original path: app/src/common/agentMentions.ts
 * Copyright (c) 2021 Dawei Ma, MIT License.
 *
 * The matching functions live in `functions/src/agentMentions.ts` so the
 * composer and Maestro's server share one copy. This module adds the
 * hand-off from the composer to `sendHumanMessage`.
 */

export { readMessageTargets, resolveAgentTargetIds, resolveSelectedAgentTargetIds, type AgentMentionCandidate, type SelectedAgentMention } from "../../functions/src/agentMentions";

let stagedTargets: string[] | undefined;

/** Remember the picker ids for the message that is about to be sent. */
export function stageAddressedBotIds(ids: readonly string[]): void {
  stagedTargets = ids.length > 0 ? [...ids] : undefined;
}

/** Read and clear the ids staged for the message being posted. */
export function takeAddressedBotIds(): string[] | undefined {
  const ids = stagedTargets;
  stagedTargets = undefined;
  return ids;
}
