import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ACTIVE,
  MAX_LOG_LINES,
  MAX_NOTE_CHARS,
  applySharedChange,
  applyWork,
  boardForAgent,
  boardFromData,
  emptyBoard,
  readSharedFile,
  rejectedRoomHint,
  resolveSharedPath,
  safeRoomId,
  writeNote,
  type SharedBoard,
} from "./sharedBoard.js";

const SECRET = "AIzaSyFAKEfakeFAKEfakeFAKEfakeFAKE12345";
const ids = (...queue: string[]) => {
  const left = [...queue];
  return () => left.shift() ?? "generated";
};

test("path: only context.md and log.md, never a parent or a separator", () => {
  assert.deepEqual(resolveSharedPath("context.md"), { ok: true, file: "context" });
  assert.deepEqual(resolveSharedPath("log.md"), { ok: true, file: "log" });
  for (const bad of ["../context.md", "..\\context.md", "/etc/passwd", "context.md/../../x", "foo/context.md", "context.md\0.log", "./context.md", "CONTEXT.MD", " notes.md", "context.md ", "rooms/other/context.md", "", "."]) {
    const result = resolveSharedPath(bad);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "path");
  }
  assert.equal(safeRoomId("room_1"), true);
  assert.equal(safeRoomId("../other"), false);
  assert.equal(safeRoomId("a/b"), false);
  assert.equal(safeRoomId(""), false);
  assert.equal(rejectedRoomHint(undefined), true);
  assert.equal(rejectedRoomHint("Salon principal"), false);
  assert.equal(rejectedRoomHint("../Salon"), true);
  assert.equal(rejectedRoomHint("a\\b"), true);
});

test("note: bounds, secrets, and a stale version write nothing", () => {
  const original = emptyBoard();
  const secret = writeNote(original, { text: `clé ${SECRET}`, expectedVersion: 0, by: "human", now: 1 });
  assert.equal(secret.ok, false);
  if (!secret.ok) assert.equal(secret.code, "secret");
  assert.equal(original.noteVersion, 0);

  const huge = writeNote(original, { text: "x".repeat(MAX_NOTE_CHARS + 1), expectedVersion: 0, by: "human", now: 1 });
  assert.equal(huge.ok, false);
  if (!huge.ok) assert.equal(huge.code, "size");

  const first = writeNote(original, { text: "  But du salon.\r\n\r\nUne règle.  ", expectedVersion: 0, by: "human", now: 5 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.board.note, "But du salon.\n\nUne règle.");
  assert.equal(first.board.noteVersion, 1);
  assert.equal(first.board.noteUpdatedBy, "human");
  assert.equal(original.note, "");

  const stale = writeNote(first.board, { text: "Autre but", expectedVersion: 0, by: "atlas", now: 6 });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.code, "stale");
  assert.equal(first.board.note, "But du salon.\n\nUne règle.");

  const same = writeNote(first.board, { text: first.board.note, expectedVersion: 1, by: "human", now: 7 });
  assert.equal(same.ok, true);
  if (same.ok) assert.equal(same.board, first.board);
});

test("log: start, note and done stay off the note and drop the oldest line", () => {
  const noted = writeNote(emptyBoard(), { text: "Garder", expectedVersion: 0, by: "human", now: 1 });
  assert.equal(noted.ok, true);
  if (!noted.ok) return;
  const started = applyWork(noted.board, { op: "start", text: "  API  ", by: "atlas", now: 2 }, ids("w1", "l1"));
  assert.equal(started.ok, true);
  if (!started.ok) return;
  assert.equal(started.board.note, "Garder");
  assert.equal(started.board.noteVersion, 1);
  assert.equal(started.board.active[0].title, "API");
  assert.equal(started.board.logVersion, 1);

  const notedLog = applyWork(started.board, { op: "note", text: "tests verts", by: "atlas", now: 3, workId: "w1" }, ids("l2"));
  assert.equal(notedLog.ok, true);
  if (!notedLog.ok) return;
  const done = applyWork(notedLog.board, { op: "done", by: "atlas", now: 4 }, ids("l3"));
  assert.equal(done.ok, true);
  if (!done.ok) return;
  assert.equal(done.board.active.length, 0);
  assert.deepEqual(done.board.log.map((entry) => entry.op), ["start", "note", "done"]);
  assert.equal(done.board.noteVersion, 1);

  const missing = applyWork(done.board, { op: "done", by: "atlas", now: 5 });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "missing");

  let board = emptyBoard();
  for (let i = 0; i < MAX_LOG_LINES + 3; i++) {
    const next = applyWork(board, { op: "note", text: `ligne ${i}`, by: "atlas", now: i }, ids(`e${i}`));
    assert.equal(next.ok, true);
    if (next.ok) board = next.board;
  }
  assert.equal(board.log.length, MAX_LOG_LINES);
  assert.equal(board.log[0].text, "ligne 3");
  assert.equal(board.noteVersion, 0);
});

test("active work is capped, and a secret never enters the log", () => {
  let board = emptyBoard();
  for (let i = 0; i < MAX_ACTIVE; i++) {
    const next = applyWork(board, { op: "start", text: `tâche ${i}`, by: "atlas", now: i }, ids(`w${i}`, `l${i}`));
    assert.equal(next.ok, true);
    if (next.ok) board = next.board;
  }
  const full = applyWork(board, { op: "start", text: "une de trop", by: "atlas", now: 99 });
  assert.equal(full.ok, false);
  if (!full.ok) assert.equal(full.code, "full");
  const secret = applyWork(board, { op: "note", text: SECRET, by: "atlas", now: 100 });
  assert.equal(secret.ok, false);
  if (!secret.ok) assert.equal(secret.code, "secret");
  assert.equal(board.log.length, MAX_ACTIVE);
});

test("a damaged document reads as an empty board, and the two files do not share a version", () => {
  assert.deepEqual(boardFromData(undefined), emptyBoard());
  assert.deepEqual(boardFromData("abîmé").note, "");
  const poisoned = boardFromData({
    note: `clé ${SECRET}`,
    noteVersion: 4,
    active: [{ id: "../x", title: "non", by: "atlas", at: 1 }, { id: "ok", title: "Oui", by: "atlas", at: 2 }],
    log: [{ id: "l", op: "note", by: "atlas", text: SECRET, at: 1 }],
    logVersion: 2,
  });
  assert.equal(poisoned.note, "");
  assert.equal(poisoned.noteVersion, 4);
  assert.deepEqual(poisoned.active.map((item) => item.id), ["ok"]);
  assert.equal(poisoned.log.length, 0);

  const saved = applySharedChange({ noteVersion: 0, logVersion: 3, log: [] }, (board) => writeNote(board, { text: "But", expectedVersion: 0, by: "human", now: 8 }));
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.equal(saved.stored.note, "But");
  assert.equal(saved.stored.logVersion, 3);
  const file = readSharedFile(saved.board, "log.md");
  assert.equal(file.ok, true);
  if (file.ok) assert.match(file.text, /# Journal/);
  assert.equal(readSharedFile(saved.board, "../log.md").ok, false);
});

test("bots receive names and the latest lines, not a path they chose", () => {
  const board: SharedBoard = {
    ...emptyBoard(),
    note: "But",
    noteVersion: 2,
    active: [{ id: "w1", title: "API", by: "atlas", at: 1 }],
    log: [{ id: "l1", op: "start", by: "atlas", text: "API", at: 1, workId: "w1" }],
    logVersion: 1,
  };
  const view = boardForAgent(board, (id) => (id === "atlas" ? "Atlas" : id));
  assert.equal(view.context_file, "context.md");
  assert.equal(view.active[0].by, "Atlas");
  assert.equal(view.log[0].work_id, "w1");
});
