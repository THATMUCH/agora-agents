// Cross-room FTS search (issue #133), after `npm run local:build`.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

const { DocDb } = createRequire(import.meta.url)("../dist/app/server.cjs");

test("FTS finds a word, a phrase and an @mention under a second on a large room", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/big").set({ ownerUid: "alice", name: "Big", createdAt: 1 });
  const msgs = db.doc("rooms/big").collection("messages");
  const batchSize = 400;
  for (let i = 0; i < 20_000; i += batchSize) {
    const batch = db.batch();
    for (let j = 0; j < batchSize; j++) {
      const n = i + j;
      batch.set(msgs.doc(`m${n}`), {
        authorId: n % 7 === 0 ? "atlas" : "human",
        kind: "text",
        text: n === 12345 ? "Please ask @Atlas about the retry policy today" : `filler message number ${n} about unrelated topics`,
        ts: n,
      });
    }
    await batch.commit();
  }

  const wordStarted = performance.now();
  const word = db.search("alice", { query: "retry" });
  const wordMs = performance.now() - wordStarted;
  assert.equal(word.mode, "fts");
  assert.equal(word.hits.length, 1);
  assert.equal(word.hits[0].docId, "m12345");
  assert.ok(wordMs < 1000, `word search took ${wordMs}ms`);

  const phraseStarted = performance.now();
  const phrase = db.search("alice", { query: '"retry policy"' });
  const phraseMs = performance.now() - phraseStarted;
  assert.equal(phrase.hits[0]?.docId, "m12345");
  assert.ok(phraseMs < 1000, `phrase search took ${phraseMs}ms`);

  const mentionStarted = performance.now();
  const mention = db.search("alice", { query: "@Atlas" });
  const mentionMs = performance.now() - mentionStarted;
  assert.equal(mention.hits[0]?.docId, "m12345");
  assert.ok(mentionMs < 1000, `mention search took ${mentionMs}ms`);

  db.close();
});

test("a hit in a room the person is not a member of is never returned", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/alice-room").set({ ownerUid: "alice", name: "Alice", createdAt: 1 });
  await db.doc("rooms/bob-room").set({ ownerUid: "bob", name: "Bob", createdAt: 2 });
  await db.doc("rooms/shared").set({ ownerUid: "bob", memberUids: ["alice"], name: "Shared", createdAt: 3 });
  await db.doc("rooms/alice-room/messages/a1").set({ authorId: "human", kind: "text", text: "shared secret word zebra", ts: 1 });
  await db.doc("rooms/bob-room/messages/b1").set({ authorId: "human", kind: "text", text: "shared secret word zebra", ts: 2 });
  await db.doc("rooms/shared/messages/s1").set({ authorId: "human", kind: "text", text: "shared secret word zebra", ts: 3 });

  const asAlice = db.search("alice", { query: "zebra" });
  assert.deepEqual(
    asAlice.hits.map((h) => h.roomId).sort(),
    ["alice-room", "shared"],
  );
  assert.ok(!asAlice.hits.some((h) => h.roomId === "bob-room"));

  const asBob = db.search("bob", { query: "zebra" });
  assert.deepEqual(
    asBob.hits.map((h) => h.roomId).sort(),
    ["bob-room", "shared"],
  );
  assert.ok(!asBob.hits.some((h) => h.roomId === "alice-room"));

  db.close();
});

test("deleted rooms and messages leave no FTS result; secret-like text is never indexed", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/r").set({ ownerUid: "alice", name: "R", createdAt: 1, shared: { note: "note about widgets", noteVersion: 1, noteUpdatedAt: 1, noteUpdatedBy: "human", active: [], log: [], logVersion: 0 } });
  await db.doc("rooms/r/messages/keep").set({ authorId: "human", kind: "text", text: "keep looking for widgets", ts: 1 });
  await db.doc("rooms/r/messages/gone").set({ authorId: "human", kind: "text", text: "temporary widgets", ts: 2 });
  await db.doc("rooms/r/messages/secret").set({ authorId: "human", kind: "text", text: "sk-abcdefghijklmnopqrstuvwxyz12", ts: 3 });
  await db.doc("bot_secrets/bot1").set({ ciphertext: "widgets-secret-blob", iv: "x" });

  assert.equal(db.search("alice", { query: "widgets" }).hits.some((h) => h.docId === "gone"), true);
  assert.equal(db.search("alice", { query: "widgets" }).hits.some((h) => h.path.includes("bot_secrets")), false);
  assert.equal(db.search("alice", { query: "sk-abcdefghijklmnopqrstuvwxyz12" }).hits.length, 0);

  await db.doc("rooms/r/messages/gone").delete();
  assert.equal(db.search("alice", { query: "temporary" }).hits.length, 0);
  assert.ok(db.search("alice", { query: "widgets" }).hits.some((h) => h.docId === "keep" || h.docId === "note"));

  await db.deleteSubtree("rooms/r");
  assert.equal(db.search("alice", { query: "widgets" }).hits.length, 0);

  db.close();
});

test("archived rooms are omitted until includeArchived is set", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/live").set({ ownerUid: "alice", name: "Live", createdAt: 1 });
  await db.doc("rooms/old").set({ ownerUid: "alice", name: "Old", createdAt: 2, archivedAt: 99 });
  await db.doc("rooms/live/messages/1").set({ authorId: "human", kind: "text", text: "needle in live", ts: 1 });
  await db.doc("rooms/old/messages/2").set({ authorId: "human", kind: "text", text: "needle in archive", ts: 2 });

  assert.deepEqual(
    db.search("alice", { query: "needle" }).hits.map((h) => h.roomId),
    ["live"],
  );
  assert.deepEqual(
    db.search("alice", { query: "needle", includeArchived: true }).hits.map((h) => h.roomId).sort(),
    ["live", "old"],
  );
  db.close();
});

test("author filter is applied in SQL before LIMIT, not starved by newer other authors", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/r").set({ ownerUid: "alice", name: "R", createdAt: 1 });
  const msgs = db.doc("rooms/r").collection("messages");
  // One older match from Atlas, then far more than limit*3 newer matches from human.
  await msgs.doc("atlas-old").set({ authorId: "atlas", kind: "text", text: "hello from atlas", ts: 1 });
  const newer = 350;
  const batchSize = 50;
  for (let i = 0; i < newer; i += batchSize) {
    const batch = db.batch();
    for (let j = 0; j < batchSize && i + j < newer; j++) {
      const n = i + j;
      batch.set(msgs.doc(`human-${n}`), { authorId: "human", kind: "text", text: "hello from human", ts: 100 + n });
    }
    await batch.commit();
  }

  const hits = db.search("alice", { query: "hello", authorId: "atlas", limit: 5 }).hits;
  assert.equal(hits.length, 1);
  assert.equal(hits[0].docId, "atlas-old");
  assert.equal(hits[0].authorId, "atlas");

  const kindHits = db.search("alice", { query: "hello", kind: "message", authorId: "atlas", limit: 5 }).hits;
  assert.equal(kindHits.length, 1);
  assert.equal(kindHits[0].docId, "atlas-old");

  db.close();
});
