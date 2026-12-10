import assert from "node:assert/strict";
import { test } from "node:test";
import { messagesInThread, transcriptForTurn, withThreadRoot } from "./replyThreads.js";

const lines = [
  { id: "root", authorId: "human", text: "Follow up on API", ts: 1 },
  { id: "a", authorId: "atlas", text: "Main reply", ts: 2 },
  { id: "r1", authorId: "human", text: "Which tests?", ts: 3, threadId: "root" },
  { id: "r2", authorId: "atlas", text: "Twelve.", ts: 4, threadId: "root" },
  { id: "b", authorId: "nova", text: "Screen", ts: 5 },
];

test("messagesInThread returns root and replies only", () => {
  assert.deepEqual(
    messagesInThread(lines, "root").map((m) => m.id),
    ["root", "r1", "r2"],
  );
});

test("transcriptForTurn scopes to the thread when threadId is set", () => {
  assert.deepEqual(
    transcriptForTurn(lines, "root", 20).map((m) => m.text),
    ["Follow up on API", "Which tests?", "Twelve."],
  );
  assert.deepEqual(
    transcriptForTurn(lines, null, 2).map((m) => m.id),
    ["r2", "b"],
  );
  assert.deepEqual(
    transcriptForTurn(lines, "root", 2).map((m) => m.id),
    ["r1", "r2"],
  );
});

test("withThreadRoot prepends a fetched root missing from the recent window", () => {
  const recent = lines.filter((m) => m.id !== "root");
  const rooted = withThreadRoot(recent, "root", lines[0]);
  assert.equal(rooted[0]?.id, "root");
  assert.deepEqual(
    transcriptForTurn(rooted, "root", 20).map((m) => m.id),
    ["root", "r1", "r2"],
  );
  assert.equal(withThreadRoot(lines, "root", lines[0]).length, lines.length);
  assert.equal(withThreadRoot(recent, "root", null).length, recent.length);
});
