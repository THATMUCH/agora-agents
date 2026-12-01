import { activityOf, agentStatus, restLabel, restOf, seenAgo } from "../data/presence";
import { MAX_TURNS_WITHOUT_HUMAN } from "../data/rules";
import type { Agent, MemoryFact, Message, RoomState } from "../types";

/** Blocs d'un message à rendre : paragraphes et listes (design v2, écran 1). Le texte reste la source, on ne réécrit rien. */
export type Block = { type: "p"; text: string } | { type: "list"; items: { text: string; check: boolean }[] };

const LIST_ITEM = /^\s*(?:(✓|✔)\s+|[-*•]\s+(✓\s+|✔\s+)?)(.+)$/;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const item = LIST_ITEM.exec(line);
    if (item) {
      const entry = { text: item[3].trim(), check: !!(item[1] || item[2]) };
      const last = blocks[blocks.length - 1];
      if (last?.type === "list") last.items.push(entry);
      else blocks.push({ type: "list", items: [entry] });
    } else {
      blocks.push({ type: "p", text: line });
    }
  }
  return blocks;
}

export type StatusTone = "online" | "working" | "resting" | "offline" | "error" | "orchestrator";
export interface StatusBadge {
  tone: StatusTone;
  label: string;
}

/** Badge en haut à droite de la carte d'un bot (En ligne · activité · En repos jusqu'à… · raison). Maestro : null, sa carte porte la pastille de tour. */
export function badgeFor(agent: Agent, presence: RoomState["presence"], now: number): StatusBadge | null {
  if (agent.mode !== "mcp" && agent.mode !== "api") return null;
  const st = agentStatus(agent, presence, now);
  if (st.state === "resting") return { tone: "resting", label: st.label };
  if (st.state === "offline") return { tone: "offline", label: "Hors ligne" };
  const doing = activityOf(agent.id, presence, now);
  return doing ? { tone: "working", label: doing } : { tone: "online", label: "En ligne" };
}

/** Ligne d'état courte de la carte « État des bots du salon » : libellé de la maquette, calculé depuis la présence réelle. */
export function railStatus(agent: Agent, presence: RoomState["presence"], now: number, busy: boolean): StatusBadge {
  const rest = agent.mode === "mcp" || agent.mode === "api" ? restOf(agent, now) : null;
  if (rest) return { tone: "resting", label: `En repos ${restLabel(rest, now)}` };
  const st = agentStatus(agent, presence, now);
  if (agent.mode === "driven") {
    if (st.state === "error") return { tone: "error", label: st.label };
    if (st.state === "online") return { tone: "orchestrator", label: busy ? "Orchestration active" : "En ligne" };
    return { tone: "offline", label: st.label };
  }
  if (st.state === "offline") {
    const seen = presence[agent.id]?.lastSeen;
    return { tone: "offline", label: `Hors ligne · ${seen ? `vu ${seenAgo(now - seen)}` : "jamais vu"}` };
  }
  const doing = activityOf(agent.id, presence, now);
  return doing ? { tone: "working", label: doing } : { tone: "online", label: "En ligne" };
}

/** Cartes de Maestro encore en attente : elles vivent dans la colonne « Décision en attente », pas dans le fil. */
export const pendingProposals = (messages: Message[]): Message[] =>
  messages.filter((m) => m.kind === "proposal" && m.status === "pending");

/** Fait mis en avant dans la carte « Mémoire du salon » : le plus récemment déposé. */
export function latestFact(facts: MemoryFact[]): MemoryFact | null {
  let latest: MemoryFact | null = null;
  for (const f of facts) if (!latest || f.ts >= latest.ts) latest = f;
  return latest;
}

/**
 * Pastille « Tour N sur 5 » : elle va sur le dernier message texte de Maestro et reflète la séquence en cours
 * (`turn.turnsSinceHuman`). Hors séquence (0 tour), aucune pastille : on n'invente pas d'historique par message.
 */
export function orchestratorTour(messages: Message[], turnsSinceHuman: number): { messageId: string; label: string } | null {
  if (turnsSinceHuman <= 0) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.authorId === "orchestrator" && m.kind === "text") {
      return { messageId: m.id, label: `Tour ${turnsSinceHuman} sur ${MAX_TURNS_WITHOUT_HUMAN}` };
    }
  }
  return null;
}
