import { AGENT_NAME, HUMAN_NAME } from "../config";
import type { Agent, WakeInfo } from "../types";

export const HUMAN = { id: "human", name: HUMAN_NAME, initials: HUMAN_NAME.slice(0, 1).toUpperCase(), color: "#333dc7" };

/** Maestro = l'agent du salon, animée par IA (API, mode "driven"). Seul agent fixe : les bots viennent du registre. */
export const ORCHESTRATOR: Agent = {
  id: "orchestrator",
  name: AGENT_NAME,
  subtitle: "Orchestration · IA",
  house: "Salon",
  initials: AGENT_NAME.slice(0, 1).toUpperCase(),
  color: "#7054c7",
  status: "online",
  mode: "driven",
};

/** La demande de réveil / d'arrêt portée par la fiche du bot, ou null si absente ou illisible. */
export function wakeOf(raw: unknown): WakeInfo | null {
  const w = raw as Partial<WakeInfo> | null | undefined;
  if (!w || (w.action !== "start" && w.action !== "stop") || !Number(w.requestedAt)) return null;
  const state = w.state === "started" || w.state === "stopped" || w.state === "failed" ? w.state : "requested";
  return { action: w.action, requestedAt: Number(w.requestedAt), state, ...(w.error ? { error: String(w.error) } : {}) };
}

/** Member bots in the room (MCP or API). Maestro stays `driven`. */
export const isMemberBot = (mode: Agent["mode"]) => mode === "mcp" || mode === "api";

/** Un bot du registre Firestore (collection `bots`, écrite par les fonctions quand un bot se connecte). */
export function botAgent(id: string, data: Record<string, unknown>): Agent {
  const mode = data.mode === "api" ? "api" : "mcp";
  const subtitle = String(data.subtitle ?? (mode === "api" ? "Bot API" : "Bot MCP"));
  const restUntil = Number(data.restUntil) || 0;
  return {
    id,
    name: String(data.name ?? id),
    subtitle,
    house: subtitle.split("·")[0].trim() || "Bot",
    initials: String(data.initials ?? "?"),
    color: String(data.color ?? "#9a9aa5"),
    status: "online",
    mode,
    ...(mode === "api"
      ? {
          provider: typeof data.provider === "string" ? data.provider : undefined,
          model: typeof data.model === "string" ? data.model : undefined,
          baseUrl: typeof data.baseUrl === "string" ? data.baseUrl : undefined,
          hasApiKey: !!data.hasApiKey,
        }
      : {}),
    rest: restUntil ? { until: restUntil, reason: String(data.restReason ?? "") } : null,
    wake: wakeOf(data.wake),
  };
}

export const findAgent = (agents: Agent[], id: string) => agents.find((a) => a.id === id);
export const botsOf = (agents: Agent[]) => agents.filter((a) => isMemberBot(a.mode));
