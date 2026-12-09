/**
 * Busy-input modes: what happens when a human writes while a bot holds the floor.
 * Interrupt is the default for existing rooms (omit busyInputDefault).
 */

/** Cap on queued human messages waiting for the current round to finish. */
export const MAX_QUEUED_HUMAN = 3;

export type BusyInputMode = "interrupt" | "queue" | "steer";

export interface QueuedHuman {
  id: string;
  text: string;
  targets?: string[];
  ts: number;
}

export interface SteerNote {
  id: string;
  text: string;
  ts: number;
}

const MODES = new Set<BusyInputMode>(["interrupt", "queue", "steer"]);

/** Absent or unknown → interrupt (unchanged behaviour for old rooms). */
export function normalizeBusyInputDefault(raw: unknown): BusyInputMode {
  return typeof raw === "string" && MODES.has(raw as BusyInputMode) ? (raw as BusyInputMode) : "interrupt";
}

/**
 * Steer needs a live MCP bot that holds the floor. API bots and Maestro thinking
 * have no mid-request channel, so they fall back to queue.
 */
export function resolveBusyMode(
  requested: BusyInputMode,
  speaker: { id: string | null; mode?: "mcp" | "api" | "driven" | null } | null,
): { mode: BusyInputMode; fallback: boolean; reason: string | null } {
  if (requested !== "steer") return { mode: requested, fallback: false, reason: null };
  if (!speaker?.id || speaker.id === "orchestrator") {
    return { mode: "queue", fallback: true, reason: "No MCP bot holds the floor right now; your note will wait until the reply is posted." };
  }
  if (speaker.mode === "api") {
    return { mode: "queue", fallback: true, reason: "API bots cannot receive a mid-turn note; your message will wait until the reply is posted." };
  }
  if (speaker.mode && speaker.mode !== "mcp") {
    return { mode: "queue", fallback: true, reason: "Only an MCP bot can receive a mid-turn note; your message will wait until the reply is posted." };
  }
  return { mode: "steer", fallback: false, reason: null };
}

/** Append one queued item; refuse when the cap is reached (caller shows the error). */
export function appendQueuedHuman(queue: QueuedHuman[] | undefined, item: QueuedHuman): { ok: true; queue: QueuedHuman[] } | { ok: false; error: string } {
  const current = Array.isArray(queue) ? queue : [];
  if (current.length >= MAX_QUEUED_HUMAN) {
    return { ok: false, error: `Queue full (${MAX_QUEUED_HUMAN} messages max). Wait for a reply, or replace the running turn.` };
  }
  return { ok: true, queue: [...current, item] };
}

/** Strip unknown shapes from stored turn.queuedHuman / turn.steers. */
export function cleanQueuedHuman(raw: unknown): QueuedHuman[] {
  if (!Array.isArray(raw)) return [];
  const out: QueuedHuman[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof (item as QueuedHuman).id === "string" ? (item as QueuedHuman).id.trim() : "";
    const text = typeof (item as QueuedHuman).text === "string" ? (item as QueuedHuman).text.trim() : "";
    const ts = Number((item as QueuedHuman).ts) || 0;
    if (!id || !text) continue;
    const targets = Array.isArray((item as QueuedHuman).targets)
      ? (item as QueuedHuman).targets!.filter((t): t is string => typeof t === "string" && !!t.trim())
      : undefined;
    out.push({ id, text, ts, ...(targets?.length ? { targets } : {}) });
    if (out.length >= MAX_QUEUED_HUMAN) break;
  }
  return out;
}

export function cleanSteerNotes(raw: unknown): SteerNote[] {
  if (!Array.isArray(raw)) return [];
  const out: SteerNote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof (item as SteerNote).id === "string" ? (item as SteerNote).id.trim() : "";
    const text = typeof (item as SteerNote).text === "string" ? (item as SteerNote).text.trim() : "";
    const ts = Number((item as SteerNote).ts) || 0;
    if (!id || !text) continue;
    out.push({ id, text, ts });
  }
  return out;
}

/** Payload MCP bots see: clearly labelled as coming from the human. */
export function humanSteerPayload(notes: SteerNote[]): { from: "human"; text: string; ts: number }[] {
  return notes.map((n) => ({ from: "human" as const, text: n.text, ts: n.ts }));
}
