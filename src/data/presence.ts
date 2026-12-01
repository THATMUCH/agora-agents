import type { Agent, RestInfo, RoomState } from "../types";

/** Le repos en cours d'un agent ; null = pas de repos, ou repos terminé (le réveil est automatique, sans écriture). */
export function restOf(a: Agent, now: number): RestInfo | null {
  return a.rest && a.rest.until > now ? a.rest : null;
}

const restTimeFmt = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const restDayFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "numeric" });

/** « jusqu'à 15:10 » ; un autre jour : « jusqu'au 24/11 à 15:10 » (heure locale de l'écran). */
export function restLabel(rest: RestInfo, now: number): string {
  const until = new Date(rest.until);
  const sameDay = restDayFmt.format(until) === restDayFmt.format(new Date(now));
  return sameDay ? `jusqu'à ${restTimeFmt.format(until)}` : `jusqu'au ${restDayFmt.format(until)} à ${restTimeFmt.format(until)}`;
}

/** Un bot MCP est « en ligne » s'il s'est manifesté au serveur depuis moins d'une minute (il doit boucler sur next_turn). */
export const PRESENCE_WINDOW_MS = 60_000;

const ago = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
};

/** « il y a 12 s » : à quand remonte la dernière manifestation d'un bot (granularité fine pour juger s'il écoute encore). */
export const seenAgo = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 5) return "à l'instant";
  if (s < 60) return `il y a ${s} s`;
  return ago(ms);
};

/** Une activité annoncée par le bot reste affichée ce temps-là, puis on la considère périmée. */
export const ACTIVITY_TTL_MS = 180_000;

/** Ce que le bot dit faire en ce moment (null si rien d'annoncé ou périmé). */
export function activityOf(agentId: string, presence: RoomState["presence"], now: number): string | null {
  const a = presence[agentId]?.activity;
  return a && a.text && now - a.ts < ACTIVITY_TTL_MS ? a.text : null;
}

export interface AgentStatus {
  state: "online" | "offline" | "error" | "resting";
  label: string;
}

/**
 * État réel d'un agent, jamais écrit en dur :
 * - bot MCP : en ligne s'il s'est manifesté depuis moins d'une minute ;
 * - Maestro : état de l'IA (dernier appel réussi, ou erreur plus récente que ce succès).
 * Le repos déclaré prime sur la présence : un bot en repos peut continuer à se manifester, il n'est pas disponible.
 */
export function agentStatus(a: Agent, presence: RoomState["presence"], now: number): AgentStatus {
  const rest = a.mode === "mcp" || a.mode === "api" ? restOf(a, now) : null;
  if (rest) return { state: "resting", label: `En repos ${restLabel(rest, now)}${rest.reason ? ` · ${rest.reason}` : ""}` };
  const p = presence[a.id];
  if (a.mode === "driven") {
    if (p?.lastError && p.lastError > (p.lastSeen ?? 0)) return { state: "error", label: `IA en erreur : ${p.error ?? "inconnue"}` };
    if (p?.lastSeen) return { state: "online", label: `IA · dernier appel ${ago(now - p.lastSeen)}` };
    return { state: "offline", label: "IA · pas encore sollicitée" };
  }
  // API bots stay online while a sealed key is stored; the server calls them when they get the floor.
  if (a.mode === "api") {
    if (!a.hasApiKey) return { state: "offline", label: `${a.subtitle} — clé API manquante` };
    const model = a.model ? ` · ${a.model}` : "";
    return { state: "online", label: `${a.subtitle}${model}` };
  }
  // Un bot qui annonce son travail (set_status) est « au travail » : en ligne même s'il n'a pas rappelé next_turn depuis plus d'une minute.
  const working = !!p?.activity && now - p.activity.ts < ACTIVITY_TTL_MS;
  const online = !!p && (now - p.lastSeen < PRESENCE_WINDOW_MS || working);
  const seen = p?.lastSeen ? `vu ${seenAgo(now - p.lastSeen)}` : "jamais vu";
  const doing = online ? activityOf(a.id, presence, now) : null;
  if (doing) return { state: "online", label: doing };
  return { state: online ? "online" : "offline", label: online ? `${a.subtitle} · ${seen}` : `${a.subtitle} — hors ligne · ${seen}` };
}

export const isOnline = (a: Agent, presence: RoomState["presence"], now: number) => agentStatus(a, presence, now).state === "online";
