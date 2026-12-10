/**
 * Busy-input modes: what happens when a human writes while a bot holds the floor.
 * Interrupt is the default for existing rooms (omit busyInputDefault).
 * Queue and steer are stored on the room turn by the sendWhileBusy callable;
 * clients never write turn.* or non-text message kinds.
 */

/** Cap on queued human messages waiting for the current round to finish. */
export const MAX_QUEUED_HUMAN = 3;

/** Cap on mid-turn steer notes waiting for the MCP bot to pick them up. */
export const MAX_STEER_NOTES = 5;

/**
 * Max text length for a queue or steer item. Lower than humanMessageCreate (8000)
 * so 3 queued + 5 steers cannot approach Firestore's 1 MiB room document limit.
 */
export const MAX_BUSY_NOTE_TEXT = 2_000;

export type BusyInputMode = "interrupt" | "queue" | "steer";

/** Item waiting on turn.queuedHuman until the round ends. `ts` is enqueue time. */
export interface QueuedHuman {
  id: string;
  text: string;
  authorUid: string;
  targets?: string[];
  threadId?: string;
  /** Enqueue time (server). Drain posts a transcript message with a fresh drain-time `ts`. */
  ts: number;
}

/** Mid-turn note for the MCP bot that holds the floor (turn.steers). */
export interface SteerNote {
  id: string;
  text: string;
  authorUid: string;
  ts: number;
}

const MODES = new Set<BusyInputMode>(["interrupt", "queue", "steer"]);
const UID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Absent or unknown → interrupt (unchanged behaviour for old rooms). */
export function normalizeBusyInputDefault(raw: unknown): BusyInputMode {
  return typeof raw === "string" && MODES.has(raw as BusyInputMode) ? (raw as BusyInputMode) : "interrupt";
}

/** True while a bot or Maestro holds the floor (composer shows busy modes). */
export function turnIsBusy(turn: { state?: unknown } | null | undefined): boolean {
  const state = typeof turn?.state === "string" ? turn.state : "idle";
  return state === "waiting_bot" || state === "summarizing";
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

/** Append one steer note; refuse when the cap is reached. */
export function appendSteerNote(steers: SteerNote[] | undefined, note: SteerNote): { ok: true; steers: SteerNote[] } | { ok: false; error: string } {
  const current = Array.isArray(steers) ? steers : [];
  if (current.length >= MAX_STEER_NOTES) {
    return { ok: false, error: `Too many notes (${MAX_STEER_NOTES} max). Wait for the bot to read them, or replace the running turn.` };
  }
  return { ok: true, steers: [...current, note] };
}

function cleanTargets(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return undefined;
  const targets = raw.filter((id): id is string => typeof id === "string" && UID_RE.test(id)).slice(0, 20);
  return targets.length ? targets : undefined;
}

/** Strip unknown shapes from stored turn.queuedHuman. */
export function cleanQueuedHuman(raw: unknown): QueuedHuman[] {
  if (!Array.isArray(raw)) return [];
  const out: QueuedHuman[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof (item as QueuedHuman).id === "string" ? (item as QueuedHuman).id.trim() : "";
    const text = typeof (item as QueuedHuman).text === "string" ? (item as QueuedHuman).text.trim() : "";
    const authorUid = typeof (item as QueuedHuman).authorUid === "string" ? (item as QueuedHuman).authorUid.trim() : "";
    const ts = Number((item as QueuedHuman).ts) || 0;
    if (!id || !text || text.length > MAX_BUSY_NOTE_TEXT || !authorUid || !UID_RE.test(authorUid)) continue;
    const targets = cleanTargets((item as QueuedHuman).targets);
    const rawThread = (item as QueuedHuman).threadId;
    const threadId = typeof rawThread === "string" ? rawThread.trim() : "";
    out.push({
      id,
      text,
      authorUid,
      ts,
      ...(targets?.length ? { targets } : {}),
      ...(threadId ? { threadId } : {}),
    });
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
    const authorUid = typeof (item as SteerNote).authorUid === "string" ? (item as SteerNote).authorUid.trim() : "";
    const ts = Number((item as SteerNote).ts) || 0;
    if (!id || !text || text.length > MAX_BUSY_NOTE_TEXT || !authorUid || !UID_RE.test(authorUid)) continue;
    out.push({ id, text, authorUid, ts });
    if (out.length >= MAX_STEER_NOTES) break;
  }
  return out;
}

/** Validate text for a busy-input enqueue (nudges; smaller than a full human message). */
export function cleanBusyText(raw: unknown, containsSecret: (t: string) => boolean): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Invalid message text." };
  const text = raw.trim();
  if (!text || text.length > MAX_BUSY_NOTE_TEXT) return { ok: false, error: "Invalid message text." };
  if (containsSecret(text)) return { ok: false, error: "Refused: the message looks like a secret (key, token). No secrets in the room." };
  return { ok: true, text };
}

/** Payload MCP bots see: clearly labelled as coming from the human. */
export function humanSteerPayload(notes: SteerNote[]): { from: "human"; text: string; ts: number }[] {
  return notes.map((n) => ({ from: "human" as const, text: n.text, ts: n.ts }));
}
