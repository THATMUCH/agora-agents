/**
 * Shared room note (`context.md`) and work log (`log.md`).
 *
 * Origin: the room-scoped context surface in Zooid's context-mcp
 * (https://github.com/zooid-ai/zooid), Copyright (c) 2026 Zooid contributors, MIT License.
 * Rewritten from scratch for Agora. Each room has two fixed names, not a
 * filesystem. A write names one of those files, checks a version, and stays
 * inside the room the caller already belongs to. No Zooid source is copied.
 */

import { containsSecret } from "./guards.js";

export const CONTEXT_FILE = "context.md";
export const LOG_FILE = "log.md";

export const MAX_NOTE_CHARS = 8000;
export const MAX_LOG_CHARS = 500;
export const MAX_TITLE_CHARS = 200;
export const MAX_LOG_LINES = 80;
export const MAX_ACTIVE = 20;

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

export type WorkOp = "start" | "note" | "done";

export interface WorkItem {
  id: string;
  title: string;
  by: string;
  at: number;
}

export interface LogEntry {
  id: string;
  op: WorkOp;
  by: string;
  text: string;
  at: number;
  workId?: string;
}

/** One room's shared note, active work, and append-only log. */
export interface SharedBoard {
  note: string;
  noteVersion: number;
  noteUpdatedAt: number;
  noteUpdatedBy: string;
  active: WorkItem[];
  log: LogEntry[];
  logVersion: number;
}

export type BoardCode = "stale" | "secret" | "size" | "path" | "empty" | "missing" | "room" | "full" | "invalid";

export type BoardError = { ok: false; error: string; code: BoardCode };

export type BoardUpdate = { ok: true; board: SharedBoard } | BoardError;

export function emptyBoard(): SharedBoard {
  return { note: "", noteVersion: 0, noteUpdatedAt: 0, noteUpdatedBy: "", active: [], log: [], logVersion: 0 };
}

/** A room document id. Slashes, dots and parent segments never match. */
export function safeRoomId(raw: unknown): raw is string {
  return typeof raw === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}$/.test(raw);
}

/**
 * True when a room name or id must be refused before any lookup.
 * An empty value is not rejected: it means "the room this bot is already in".
 */
export function rejectedRoomHint(raw: unknown): boolean {
  if (typeof raw !== "string") return true;
  if (raw.length === 0 || raw.length > 80) return true;
  if (raw.includes("..") || raw === ".") return true;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 32 || raw[i] === "/" || raw[i] === "\\") return true;
  }
  return false;
}

export type SharedFile = "context" | "log";

/** Only the two fixed names. Anything with a separator or a parent segment is refused. */
export function resolveSharedPath(raw: unknown): { ok: true; file: SharedFile } | BoardError {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64 || raw !== raw.trim()) {
    return { ok: false, code: "path", error: "Chemin refusé." };
  }
  if (raw.includes("..") || raw.startsWith(".")) return { ok: false, code: "path", error: "Chemin refusé." };
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 32 || raw[i] === "/" || raw[i] === "\\") return { ok: false, code: "path", error: "Chemin refusé." };
  }
  if (raw === CONTEXT_FILE) return { ok: true, file: "context" };
  if (raw === LOG_FILE) return { ok: true, file: "log" };
  return { ok: false, code: "path", error: "Ce salon n'a que context.md et log.md." };
}

function cleanAuthor(by: string): string {
  const author = by.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!author || containsSecret(author)) return "bot";
  return author;
}

function oneLine(raw: unknown, max: number): { ok: true; text: string } | BoardError {
  if (typeof raw !== "string") return { ok: false, code: "invalid", error: "Le texte est illisible." };
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, code: "empty", error: "Texte vide." };
  if (text.length > max) return { ok: false, code: "size", error: `Texte trop long (${max} caractères au plus).` };
  if (containsSecret(text)) return { ok: false, code: "secret", error: "Refusé : ça ressemble à un secret (clé, jeton). Aucun secret dans le salon." };
  return { ok: true, text };
}

function cleanNote(raw: unknown): { ok: true; text: string } | BoardError {
  if (typeof raw !== "string") return { ok: false, code: "invalid", error: "La note doit être un texte." };
  let text = raw.replace(/\r\n/g, "\n");
  if (text.includes("\u0000")) return { ok: false, code: "invalid", error: "La note doit être un texte." };
  text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  if (text.length > MAX_NOTE_CHARS) return { ok: false, code: "size", error: `La note fait ${MAX_NOTE_CHARS} caractères au maximum.` };
  if (containsSecret(text)) return { ok: false, code: "secret", error: "Refusé : la note ressemble à un secret (clé, jeton). Aucun secret dans le salon." };
  return { ok: true, text };
}

function goodVersion(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 1_000_000_000;
}

function newId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ID_CHARS[b % ID_CHARS.length];
  return out;
}

const STORED_ID = /^[A-Za-z0-9_-]{1,40}$/;

function keepText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const text = raw.replace(/\s+/g, " ").trim().slice(0, max);
  return text && !containsSecret(text) ? text : "";
}

/** Read a stored board without trusting its shape. Oversized or secret text is dropped. */
export function boardFromData(raw: unknown): SharedBoard {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const noteRaw = typeof o.note === "string" ? o.note.replace(/\r\n/g, "\n").trim() : "";
  const note = noteRaw.length <= MAX_NOTE_CHARS && !containsSecret(noteRaw) ? noteRaw : "";
  const active: WorkItem[] = [];
  if (Array.isArray(o.active)) {
    for (const item of o.active) {
      if (active.length >= MAX_ACTIVE) break;
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const id = typeof row.id === "string" && STORED_ID.test(row.id) ? row.id : "";
      const title = keepText(row.title, MAX_TITLE_CHARS);
      const by = keepText(row.by, 80);
      const at = Number(row.at) || 0;
      if (id && title && by) active.push({ id, title, by, at });
    }
  }
  const log: LogEntry[] = [];
  if (Array.isArray(o.log)) {
    const start = Math.max(0, o.log.length - MAX_LOG_LINES);
    for (const item of o.log.slice(start)) {
      const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const op = row.op === "start" || row.op === "note" || row.op === "done" ? row.op : null;
      const id = typeof row.id === "string" && STORED_ID.test(row.id) ? row.id : "";
      const text = keepText(row.text, MAX_LOG_CHARS);
      const by = keepText(row.by, 80);
      const at = Number(row.at) || 0;
      const workId = typeof row.workId === "string" && STORED_ID.test(row.workId) ? row.workId : undefined;
      if (op && id && text && by) log.push({ id, op, by, text, at, ...(workId ? { workId } : {}) });
    }
  }
  return {
    note,
    noteVersion: goodVersion(o.noteVersion) ? o.noteVersion : 0,
    noteUpdatedAt: Number(o.noteUpdatedAt) || 0,
    noteUpdatedBy: keepText(o.noteUpdatedBy, 80),
    active,
    log,
    logVersion: goodVersion(o.logVersion) ? o.logVersion : 0,
  };
}

/** Plain object safe to store: no undefined fields. */
export function storedBoard(board: SharedBoard): Record<string, unknown> {
  return {
    note: board.note,
    noteVersion: board.noteVersion,
    noteUpdatedAt: board.noteUpdatedAt,
    noteUpdatedBy: board.noteUpdatedBy,
    logVersion: board.logVersion,
    active: board.active.map(({ id, title, by, at }) => ({ id, title, by, at })),
    log: board.log.map((entry) => ({
      id: entry.id,
      op: entry.op,
      by: entry.by,
      text: entry.text,
      at: entry.at,
      ...(entry.workId ? { workId: entry.workId } : {}),
    })),
  };
}

/**
 * Replace the note when `expectedVersion` is the version just read.
 * A mismatch writes nothing. The log is left as it was.
 */
export function writeNote(board: SharedBoard, input: { text: unknown; expectedVersion: unknown; by: string; now: number }): BoardUpdate {
  const cleaned = cleanNote(input.text);
  if (!cleaned.ok) return cleaned;
  if (!goodVersion(input.expectedVersion) || input.expectedVersion !== board.noteVersion) {
    return { ok: false, code: "stale", error: "La note a changé depuis ta lecture. Relis-la, puis réessaie." };
  }
  if (cleaned.text === board.note) return { ok: true, board };
  return {
    ok: true,
    board: {
      ...board,
      note: cleaned.text,
      noteVersion: board.noteVersion + 1,
      noteUpdatedAt: Number.isFinite(input.now) ? input.now : 0,
      noteUpdatedBy: cleanAuthor(input.by),
    },
  };
}

export interface WorkInput {
  op: WorkOp;
  text?: unknown;
  by: string;
  now: number;
  workId?: unknown;
}

/** Append start, note, or done. Does not change the shared note or its version. */
export function applyWork(board: SharedBoard, input: WorkInput, ids: () => string = newId): BoardUpdate {
  const by = cleanAuthor(input.by);
  const at = Number.isFinite(input.now) ? input.now : 0;
  const wantId = input.workId === undefined || input.workId === "" ? undefined : input.workId;
  if (wantId !== undefined && (typeof wantId !== "string" || !STORED_ID.test(wantId))) {
    return { ok: false, code: "invalid", error: "Travail introuvable." };
  }

  let text = "";
  let workId: string | undefined;
  let active = board.active;

  if (input.op === "start") {
    const line = oneLine(input.text, MAX_TITLE_CHARS);
    if (!line.ok) return line;
    if (board.active.length >= MAX_ACTIVE) return { ok: false, code: "full", error: `${MAX_ACTIVE} travaux en cours au maximum.` };
    text = line.text;
    workId = ids();
    active = [...board.active, { id: workId, title: text, by, at }];
  } else if (input.op === "note") {
    const line = oneLine(input.text, MAX_LOG_CHARS);
    if (!line.ok) return line;
    text = line.text;
    if (wantId) {
      if (!board.active.some((item) => item.id === wantId)) return { ok: false, code: "missing", error: "Ce travail n'est plus en cours." };
      workId = wantId;
    }
  } else {
    const owned = board.active.filter((item) => item.by === by);
    const target = wantId ? board.active.find((item) => item.id === wantId) : owned.length === 1 ? owned[0] : undefined;
    if (!target) {
      return { ok: false, code: "missing", error: wantId || owned.length === 0 ? "Ce travail n'est plus en cours." : "Plusieurs travaux sont en cours : précise work_id." };
    }
    const line = input.text === undefined || input.text === "" ? { ok: true as const, text: target.title } : oneLine(input.text, MAX_LOG_CHARS);
    if (!line.ok) return line;
    text = line.text;
    workId = target.id;
    active = board.active.filter((item) => item.id !== target.id);
  }

  const entry: LogEntry = { id: ids(), op: input.op, by, text, at, ...(workId ? { workId } : {}) };
  const log = [...board.log, entry].slice(-MAX_LOG_LINES);
  return { ok: true, board: { ...board, active, log, logVersion: board.logVersion + 1 } };
}

/** Run `change` on a defensive copy of stored data. The caller writes `stored` in the same transaction. */
export function applySharedChange(raw: unknown, change: (board: SharedBoard) => BoardUpdate): { ok: true; board: SharedBoard; stored: Record<string, unknown> } | BoardError {
  const result = change(boardFromData(raw));
  if (!result.ok) return result;
  return { ok: true, board: result.board, stored: storedBoard(result.board) };
}

export function renderLog(board: SharedBoard, nameOf: (id: string) => string = (id) => id): string {
  const active = board.active.length
    ? board.active.map((item) => `- ${item.title} — ${nameOf(item.by)}`).join("\n")
    : "- (personne)";
  const lines = board.log.length
    ? board.log.map((entry) => `- ${entry.op} — ${nameOf(entry.by)} — ${entry.text}`).join("\n")
    : "- (vide)";
  return `# Travail en cours\n${active}\n\n# Journal\n${lines}\n`;
}

export function readSharedFile(board: SharedBoard, path: unknown, nameOf: (id: string) => string = (id) => id): { ok: true; file: SharedFile; text: string; version: number } | BoardError {
  const resolved = resolveSharedPath(path);
  if (!resolved.ok) return resolved;
  if (resolved.file === "context") return { ok: true, file: "context", text: board.note, version: board.noteVersion };
  return { ok: true, file: "log", text: renderLog(board, nameOf), version: board.logVersion };
}

/** What a bot sees at the start of a turn. Names, not account ids, except when the name is unknown. */
export function boardForAgent(board: SharedBoard, nameOf: (id: string) => string) {
  return {
    context_file: CONTEXT_FILE,
    context_version: board.noteVersion,
    context: board.note,
    log_file: LOG_FILE,
    log_version: board.logVersion,
    active: board.active.map((item) => ({ id: item.id, title: item.title, by: nameOf(item.by), at: item.at })),
    log: board.log.slice(-15).map((entry) => ({ op: entry.op, by: nameOf(entry.by), text: entry.text, at: entry.at, work_id: entry.workId ?? null })),
  };
}
