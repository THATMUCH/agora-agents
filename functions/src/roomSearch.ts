import { containsSecret } from "./guards.js";

function isArchived(data: { archivedAt?: unknown } | null | undefined): boolean {
  const at = data?.archivedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0;
}

/**
 * Cross-room search helpers shared by the local FTS index and the hosted
 * client-side search over already loaded content (issue #133).
 */

/** Owner plus optional `memberUids` (same rule as approvals; kept local to avoid pulling Node crypto into the UI). */
export function searchMemberUids(room: { ownerUid?: unknown; memberUids?: unknown } | null | undefined): string[] {
  if (!room) return [];
  const owner = typeof room.ownerUid === "string" ? room.ownerUid.trim() : "";
  const extra = Array.isArray(room.memberUids)
    ? room.memberUids.filter((uid): uid is string => typeof uid === "string" && uid.trim() !== "").map((uid) => uid.trim())
    : [];
  return [...new Set([owner, ...extra].filter(Boolean))];
}

export const SEARCH_KINDS = ["message", "decision", "memory"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchHit {
  roomId: string;
  roomName: string;
  kind: SearchKind;
  authorId: string;
  ts: number;
  /** Stable document id inside the room (message, fact, approval, note, log entry). */
  docId: string;
  /** Full document path when known (local FTS); empty for client-limited hits. */
  path: string;
  snippet: string;
}

export interface SearchFilters {
  query: string;
  roomId?: string;
  authorId?: string;
  kind?: SearchKind;
  fromTs?: number;
  toTs?: number;
  includeArchived?: boolean;
  limit?: number;
}

export type SearchMode = "fts" | "clientLimited";

export interface SearchResult {
  mode: SearchMode;
  hits: SearchHit[];
}

export const DEFAULT_SEARCH_LIMIT = 40;
export const MAX_SEARCH_LIMIT = 100;
export const MAX_SEARCH_QUERY = 200;
export const MAX_SNIPPET = 160;

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** True when this signed-in person may see the room (owner or listed member). */
export function canSearchRoom(uid: string, room: { ownerUid?: unknown; memberUids?: unknown } | null | undefined): boolean {
  if (!uid.trim()) return false;
  return searchMemberUids(room).includes(uid.trim());
}

/** Rooms the caller may search, optionally dropping archived ones. */
export function roomsVisibleForSearch<T extends { id: string; data: { ownerUid?: unknown; memberUids?: unknown; archivedAt?: unknown; name?: unknown } }>(
  uid: string,
  rooms: readonly T[],
  includeArchived = false,
): T[] {
  return rooms.filter((room) => canSearchRoom(uid, room.data) && (includeArchived || !isArchived(room.data)));
}

export function parseSearchKind(raw: unknown): SearchKind | undefined {
  return typeof raw === "string" && (SEARCH_KINDS as readonly string[]).includes(raw) ? (raw as SearchKind) : undefined;
}

/** Normalize filters from a callable or UI form. Empty query → null. */
export function cleanSearchFilters(raw: Record<string, unknown> | SearchFilters): SearchFilters | null {
  const query = typeof raw.query === "string" ? raw.query.trim().slice(0, MAX_SEARCH_QUERY) : "";
  if (!query) return null;
  const roomId = typeof raw.roomId === "string" && raw.roomId.trim() ? raw.roomId.trim() : undefined;
  const authorId = typeof raw.authorId === "string" && raw.authorId.trim() ? raw.authorId.trim() : undefined;
  const kind = parseSearchKind(raw.kind);
  const fromTs = typeof raw.fromTs === "number" && Number.isFinite(raw.fromTs) ? raw.fromTs : undefined;
  const toTs = typeof raw.toTs === "number" && Number.isFinite(raw.toTs) ? raw.toTs : undefined;
  const includeArchived = raw.includeArchived === true;
  const limitRaw = typeof raw.limit === "number" && Number.isFinite(raw.limit) ? Math.floor(raw.limit) : DEFAULT_SEARCH_LIMIT;
  const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, limitRaw));
  return { query, roomId, authorId, kind, fromTs, toTs, includeArchived, limit };
}

/**
 * Turn a user query into an FTS5 MATCH expression.
 * Words become AND terms; a quoted phrase stays a phrase; `@name` becomes `name`
 * (FTS tokenizes `@` away). Returns null when nothing searchable remains.
 */
export function ftsMatchQuery(raw: string): string | null {
  const trimmed = raw.trim().slice(0, MAX_SEARCH_QUERY);
  if (!trimmed) return null;
  const phrase = trimmed.match(/^"([^"]{1,180})"$/);
  if (phrase) {
    const inner = phrase[1].trim().replace(/"/g, " ");
    return inner ? `"${inner.replace(/\s+/g, " ")}"` : null;
  }
  const terms = trimmed
    .replace(/[^\p{L}\p{N}@_-]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^@+/, "").replace(/["*]/g, ""))
    .filter((t) => t.length > 0);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t}"`).join(" ");
}

/** Case-insensitive substring match used by the hosted / demo client search. */
export function textMatchesQuery(haystack: string, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return false;
  const phrase = q.match(/^"([^"]+)"$/);
  const needle = (phrase ? phrase[1] : q).replace(/^@+/, "").trim();
  if (!needle) return false;
  return haystack.toLocaleLowerCase().includes(needle);
}

export function makeSnippet(text: string, query: string, max = MAX_SNIPPET): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const q = query.trim().replace(/^"|"$/g, "").replace(/^@+/, "").trim();
  const lower = flat.toLocaleLowerCase();
  const at = q ? lower.indexOf(q.toLocaleLowerCase()) : -1;
  if (at < 0) return flat.slice(0, max);
  const start = Math.max(0, at - Math.floor(max / 3));
  const chunk = flat.slice(start, start + max);
  return `${start > 0 ? "…" : ""}${chunk}${start + max < flat.length ? "…" : ""}`;
}

/** Indexable rows extracted from a stored document. Secret-like text is dropped. */
export interface IndexableRow {
  path: string;
  roomId: string;
  docId: string;
  kind: SearchKind;
  authorId: string;
  ts: number;
  body: string;
}

function joinParts(...parts: unknown[]): string {
  return parts
    .filter((p): p is string => typeof p === "string" && p.trim() !== "")
    .map((p) => p.trim())
    .join("\n");
}

function safeBody(text: string): string | null {
  const body = text.replace(/\s+/g, " ").trim();
  if (!body || containsSecret(body)) return null;
  return body;
}

/**
 * Map a docs-table path + JSON payload to zero or more FTS rows.
 * Only room messages, memory, approvals, and the shared note / work log are indexed.
 */
export function indexableRows(path: string, data: Record<string, unknown> | null | undefined): IndexableRow[] {
  if (!data) return [];
  const message = path.match(/^rooms\/([^/]+)\/messages\/([^/]+)$/);
  if (message) {
    const [, roomId, docId] = message;
    const msgKind = data.kind === "proposal" ? "decision" : "message";
    const outcome =
      data.kind === "proposal" && typeof data.status === "string" && data.status !== "pending" ? `status:${data.status}` : "";
    const body = safeBody(joinParts(data.text, data.instruction, data.detail, outcome));
    if (!body) return [];
    const authorId = typeof data.authorId === "string" && data.authorId ? data.authorId : "unknown";
    const ts = typeof data.ts === "number" && Number.isFinite(data.ts) ? data.ts : 0;
    return [{ path, roomId, docId, kind: msgKind, authorId, ts, body }];
  }

  const memory = path.match(/^rooms\/([^/]+)\/memory\/([^/]+)$/);
  if (memory) {
    const [, roomId, docId] = memory;
    const body = safeBody(joinParts(data.text, data.source));
    if (!body) return [];
    const authorId = typeof data.source === "string" && data.source ? data.source : "unknown";
    const ts = typeof data.ts === "number" && Number.isFinite(data.ts) ? data.ts : 0;
    const kind: SearchKind = data.kind === "decision" ? "decision" : "memory";
    return [{ path, roomId, docId, kind, authorId, ts, body }];
  }

  const approval = path.match(/^rooms\/([^/]+)\/approvals\/([^/]+)$/);
  if (approval) {
    const [, roomId, docId] = approval;
    const action = isMap(data.action) ? data.action : {};
    const decision = isMap(data.decision) ? data.decision : {};
    const body = safeBody(
      joinParts(data.title, action.summary, action.command, data.status, typeof decision.decision === "string" ? decision.decision : ""),
    );
    if (!body) return [];
    const authorId = typeof data.agentId === "string" && data.agentId ? data.agentId : "unknown";
    const ts = typeof data.createdAt === "number" && Number.isFinite(data.createdAt) ? data.createdAt : 0;
    return [{ path, roomId, docId, kind: "decision", authorId, ts, body }];
  }

  const room = path.match(/^rooms\/([^/]+)$/);
  if (room) {
    const [, roomId] = room;
    const shared = isMap(data.shared) ? data.shared : null;
    if (!shared) return [];
    const rows: IndexableRow[] = [];
    const note = typeof shared.note === "string" ? shared.note : "";
    const noteBody = safeBody(note);
    if (noteBody) {
      rows.push({
        path: `${path}/shared/note`,
        roomId,
        docId: "note",
        kind: "memory",
        authorId: typeof shared.noteUpdatedBy === "string" && shared.noteUpdatedBy ? shared.noteUpdatedBy : "unknown",
        ts: typeof shared.noteUpdatedAt === "number" && Number.isFinite(shared.noteUpdatedAt) ? shared.noteUpdatedAt : 0,
        body: noteBody,
      });
    }
    const log = Array.isArray(shared.log) ? shared.log : [];
    for (const entry of log) {
      if (!isMap(entry)) continue;
      const id = typeof entry.id === "string" && entry.id ? entry.id : "";
      if (!id) continue;
      const body = safeBody(joinParts(entry.text, entry.op, entry.title));
      if (!body) continue;
      rows.push({
        path: `${path}/shared/log/${id}`,
        roomId,
        docId: id,
        kind: "memory",
        authorId: typeof entry.by === "string" && entry.by ? entry.by : "unknown",
        ts: typeof entry.at === "number" && Number.isFinite(entry.at) ? entry.at : 0,
        body,
      });
    }
    return rows;
  }

  return [];
}

/** Paths whose FTS rows must be cleared when this document is written or deleted. */
export function indexPathsToClear(path: string, previous: Record<string, unknown> | null | undefined): string[] {
  if (/^rooms\/[^/]+$/.test(path)) {
    const shared = previous && isMap(previous.shared) ? previous.shared : null;
    const paths = [`${path}/shared/note`];
    const log = shared && Array.isArray(shared.log) ? shared.log : [];
    for (const entry of log) {
      if (isMap(entry) && typeof entry.id === "string" && entry.id) paths.push(`${path}/shared/log/${entry.id}`);
    }
    return paths;
  }
  if (/^rooms\/[^/]+\/(messages|memory|approvals)\/[^/]+$/.test(path)) return [path];
  return [];
}

export interface LoadedRoomContent {
  roomId: string;
  roomName: string;
  archived?: boolean;
  messages?: readonly {
    id: string;
    authorId: string;
    kind?: string;
    text: string;
    instruction?: string;
    detail?: string;
    status?: string;
    ts: number;
  }[];
  memory?: readonly { id: string; text: string; source: string; kind?: string; ts: number }[];
  approvals?: readonly {
    id: string;
    agentId: string;
    title: string;
    summary: string;
    command?: string;
    status: string;
    createdAt: number;
  }[];
  shared?: {
    note?: string;
    noteUpdatedBy?: string;
    noteUpdatedAt?: number;
    log?: readonly { id: string; text: string; by: string; op?: string; at: number }[];
  };
}

/**
 * Bounded search over content already in memory (hosted / demo).
 * Does not fetch; callers must only pass rooms the person can see.
 */
export function searchLoadedContent(uid: string, rooms: readonly LoadedRoomContent[], filters: SearchFilters, roomAccess: readonly { id: string; data: { ownerUid?: unknown; memberUids?: unknown; archivedAt?: unknown } }[]): SearchResult {
  const allowed = new Set(roomsVisibleForSearch(uid, roomAccess, filters.includeArchived).map((r) => r.id));
  const hits: SearchHit[] = [];
  const limit = filters.limit ?? DEFAULT_SEARCH_LIMIT;

  for (const room of rooms) {
    if (!allowed.has(room.roomId)) continue;
    if (filters.roomId && room.roomId !== filters.roomId) continue;
    if (!filters.includeArchived && room.archived) continue;

    const push = (hit: SearchHit) => {
      if (filters.authorId && hit.authorId !== filters.authorId) return;
      if (filters.kind && hit.kind !== filters.kind) return;
      if (filters.fromTs !== undefined && hit.ts < filters.fromTs) return;
      if (filters.toTs !== undefined && hit.ts > filters.toTs) return;
      hits.push(hit);
    };

    for (const m of room.messages ?? []) {
      const kind: SearchKind = m.kind === "proposal" ? "decision" : "message";
      const body = joinParts(m.text, m.instruction, m.detail, m.status && m.kind === "proposal" ? `status:${m.status}` : "");
      if (!body || containsSecret(body) || !textMatchesQuery(body, filters.query)) continue;
      push({
        roomId: room.roomId,
        roomName: room.roomName,
        kind,
        authorId: m.authorId,
        ts: m.ts,
        docId: m.id,
        path: `rooms/${room.roomId}/messages/${m.id}`,
        snippet: makeSnippet(body, filters.query),
      });
    }

    for (const fact of room.memory ?? []) {
      const body = joinParts(fact.text, fact.source);
      if (!body || containsSecret(body) || !textMatchesQuery(body, filters.query)) continue;
      push({
        roomId: room.roomId,
        roomName: room.roomName,
        kind: fact.kind === "decision" ? "decision" : "memory",
        authorId: fact.source,
        ts: fact.ts,
        docId: fact.id,
        path: `rooms/${room.roomId}/memory/${fact.id}`,
        snippet: makeSnippet(body, filters.query),
      });
    }

    for (const a of room.approvals ?? []) {
      const body = joinParts(a.title, a.summary, a.command, a.status);
      if (!body || containsSecret(body) || !textMatchesQuery(body, filters.query)) continue;
      push({
        roomId: room.roomId,
        roomName: room.roomName,
        kind: "decision",
        authorId: a.agentId,
        ts: a.createdAt,
        docId: a.id,
        path: `rooms/${room.roomId}/approvals/${a.id}`,
        snippet: makeSnippet(body, filters.query),
      });
    }

    const note = room.shared?.note ?? "";
    if (note && !containsSecret(note) && textMatchesQuery(note, filters.query)) {
      push({
        roomId: room.roomId,
        roomName: room.roomName,
        kind: "memory",
        authorId: room.shared?.noteUpdatedBy || "unknown",
        ts: room.shared?.noteUpdatedAt ?? 0,
        docId: "note",
        path: `rooms/${room.roomId}/shared/note`,
        snippet: makeSnippet(note, filters.query),
      });
    }
    for (const entry of room.shared?.log ?? []) {
      const body = joinParts(entry.text, entry.op);
      if (!body || containsSecret(body) || !textMatchesQuery(body, filters.query)) continue;
      push({
        roomId: room.roomId,
        roomName: room.roomName,
        kind: "memory",
        authorId: entry.by,
        ts: entry.at,
        docId: entry.id,
        path: `rooms/${room.roomId}/shared/log/${entry.id}`,
        snippet: makeSnippet(body, filters.query),
      });
    }
  }

  hits.sort((a, b) => b.ts - a.ts || a.path.localeCompare(b.path));
  return { mode: "clientLimited", hits: hits.slice(0, limit) };
}

/** Apply post-FTS filters that are cheaper in JS (author / kind / dates). */
export function filterHits(hits: readonly SearchHit[], filters: SearchFilters): SearchHit[] {
  const limit = filters.limit ?? DEFAULT_SEARCH_LIMIT;
  return hits
    .filter((hit) => {
      if (filters.roomId && hit.roomId !== filters.roomId) return false;
      if (filters.authorId && hit.authorId !== filters.authorId) return false;
      if (filters.kind && hit.kind !== filters.kind) return false;
      if (filters.fromTs !== undefined && hit.ts < filters.fromTs) return false;
      if (filters.toTs !== undefined && hit.ts > filters.toTs) return false;
      return true;
    })
    .slice(0, limit);
}
