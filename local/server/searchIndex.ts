import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  ftsMatchQuery,
  indexPathsToClear,
  indexableRows,
  searchMemberUids,
  type SearchFilters,
  type SearchHit,
  type SearchResult,
} from "../../functions/src/roomSearch.js";

function isArchived(data: { archivedAt?: unknown } | null | undefined): boolean {
  const at = data?.archivedAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0;
}

/**
 * SQLite FTS5 index kept in step with the document store (issue #133).
 * Only room messages, approvals, memory, and the shared note / work log are indexed.
 */

export const SEARCH_SCHEMA_VERSION = 1;

type Sql = DatabaseSync;

function createSearchTables(sql: Sql): void {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS search_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS search_map (path TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL UNIQUE);
    CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
      body,
      path UNINDEXED,
      room_id UNINDEXED,
      doc_id UNINDEXED,
      kind UNINDEXED,
      author_id UNINDEXED,
      ts UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2'
    );
  `);
}

function readSchemaVersion(sql: Sql): string | null {
  const row = sql.prepare("SELECT value FROM search_meta WHERE key = 'schema'").get() as { value: string } | undefined;
  return row?.value ?? null;
}

function writeSchemaVersion(sql: Sql): void {
  sql.prepare("INSERT INTO search_meta(key, value) VALUES('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(SEARCH_SCHEMA_VERSION));
}

function removePaths(sql: Sql, paths: readonly string[]): void {
  const find = sql.prepare("SELECT fts_rowid FROM search_map WHERE path = ?");
  const delFts = sql.prepare("DELETE FROM search_fts WHERE rowid = ?");
  const delMap = sql.prepare("DELETE FROM search_map WHERE path = ?");
  for (const path of paths) {
    const row = find.get(path) as { fts_rowid: number | bigint } | undefined;
    if (row) delFts.run(row.fts_rowid);
    delMap.run(path);
  }
}

function upsertRow(
  sql: Sql,
  row: {
    path: string;
    roomId: string;
    docId: string;
    kind: string;
    authorId: string;
    ts: number;
    body: string;
  },
): void {
  removePaths(sql, [row.path]);
  sql.prepare("INSERT INTO search_fts(body, path, room_id, doc_id, kind, author_id, ts) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    row.body,
    row.path,
    row.roomId,
    row.docId,
    row.kind,
    row.authorId,
    row.ts,
  );
  const ftsRowid = (sql.prepare("SELECT last_insert_rowid() AS id").get() as { id: number | bigint }).id;
  sql.prepare("INSERT INTO search_map(path, fts_rowid) VALUES (?, ?)").run(row.path, ftsRowid);
}

/** Create FTS tables; rebuild when empty with existing docs, or when the schema version changes. */
export function initSearchIndex(sql: Sql): void {
  createSearchTables(sql);
  const version = readSchemaVersion(sql);
  const mapped = Number((sql.prepare("SELECT COUNT(*) AS n FROM search_map").get() as { n: number | bigint }).n);
  if (version === String(SEARCH_SCHEMA_VERSION)) {
    if (mapped > 0) return;
    const docs = Number((sql.prepare("SELECT COUNT(*) AS n FROM docs").get() as { n: number | bigint }).n);
    if (docs === 0) {
      writeSchemaVersion(sql);
      return;
    }
  }
  // Missing version, bumped version, or empty index with existing docs → full rebuild.
  rebuildSearchIndex(sql);
}

/** Full rebuild from the docs table. Used on first open and after a schema bump. */
export function rebuildSearchIndex(sql: Sql): void {
  createSearchTables(sql);
  sql.exec("DELETE FROM search_map; DELETE FROM search_fts;");
  const rows = sql.prepare("SELECT path, data FROM docs").all() as { path: string; data: string }[];
  for (const row of rows) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(row.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    for (const item of indexableRows(row.path, data)) upsertRow(sql, item);
  }
  writeSchemaVersion(sql);
}

/**
 * Keep the FTS index aligned with one document write or delete.
 * Must run inside the same SQLite transaction as the docs mutation.
 */
export function syncSearchForWrite(sql: Sql, path: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null): void {
  createSearchTables(sql);
  const clear = new Set(indexPathsToClear(path, before));
  for (const p of indexPathsToClear(path, after)) clear.add(p);
  if (clear.size) removePaths(sql, [...clear]);
  if (!after) return;
  for (const item of indexableRows(path, after)) upsertRow(sql, item);
}

function roomNameOf(sql: Sql, roomId: string): string {
  const row = sql.prepare("SELECT data FROM docs WHERE path = ?").get(`rooms/${roomId}`) as { data: string } | undefined;
  if (!row) return roomId;
  try {
    const data = JSON.parse(row.data) as { name?: unknown };
    return typeof data.name === "string" && data.name.trim() ? data.name.trim() : roomId;
  } catch {
    return roomId;
  }
}

function allowedRoomIds(sql: Sql, uid: string, includeArchived: boolean, onlyRoomId?: string): string[] {
  const rows = sql.prepare("SELECT path, data FROM docs WHERE parent = 'rooms'").all() as { path: string; data: string }[];
  const out: string[] = [];
  for (const row of rows) {
    const roomId = row.path.slice("rooms/".length);
    if (onlyRoomId && roomId !== onlyRoomId) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(row.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!searchMemberUids(data).includes(uid)) continue;
    if (!includeArchived && isArchived(data)) continue;
    out.push(roomId);
  }
  return out;
}

/**
 * Full-text search restricted to rooms the caller owns or belongs to.
 * Author, kind and date filters run in SQL before LIMIT so they cannot be
 * starved by newer non-matching rows.
 */
export function searchRooms(sql: Sql, uid: string, filters: SearchFilters): SearchResult {
  createSearchTables(sql);
  const match = ftsMatchQuery(filters.query);
  if (!match) return { mode: "fts", hits: [] };

  const rooms = allowedRoomIds(sql, uid, !!filters.includeArchived, filters.roomId);
  if (rooms.length === 0) return { mode: "fts", hits: [] };

  const placeholders = rooms.map(() => "?").join(",");
  const args: SQLInputValue[] = [match, ...rooms];
  let where =
    `WHERE search_fts MATCH ?
       AND room_id IN (${placeholders})`;
  if (filters.authorId) {
    where += " AND author_id = ?";
    args.push(filters.authorId);
  }
  if (filters.kind) {
    where += " AND kind = ?";
    args.push(filters.kind);
  }
  if (filters.fromTs !== undefined) {
    where += " AND ts >= ?";
    args.push(filters.fromTs);
  }
  if (filters.toTs !== undefined) {
    where += " AND ts <= ?";
    args.push(filters.toTs);
  }
  const limit = Math.max(1, Math.min(100, filters.limit ?? 40));
  args.push(limit);

  const rows = sql
    .prepare(
      `SELECT path, room_id AS roomId, doc_id AS docId, kind, author_id AS authorId, ts,
              snippet(search_fts, 0, '', '', '…', 24) AS snippet
       FROM search_fts
       ${where}
       ORDER BY ts DESC, path ASC
       LIMIT ?`,
    )
    .all(...args) as {
    path: string;
    roomId: string;
    docId: string;
    kind: string;
    authorId: string;
    ts: number | bigint;
    snippet: string;
  }[];

  const names = new Map<string, string>();
  const hits: SearchHit[] = rows.map((row) => {
    if (!names.has(row.roomId)) names.set(row.roomId, roomNameOf(sql, row.roomId));
    return {
      path: row.path,
      roomId: row.roomId,
      roomName: names.get(row.roomId)!,
      docId: row.docId,
      kind: row.kind as SearchHit["kind"],
      authorId: row.authorId,
      ts: Number(row.ts),
      snippet: row.snippet || "",
    };
  });

  return { mode: "fts", hits };
}
