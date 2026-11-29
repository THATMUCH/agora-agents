// Note partagée : le champ `shared` reste sur le document du salon, et l'interface ne peut pas l'écrire.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { DocDb, Forbidden, writeForUi, applySharedChange, writeNote } = createRequire(import.meta.url)("../dist/app/server.cjs");

test("note partagée : transaction atomique sur SQLite, écriture directe refusée", async () => {
  const db = new DocDb(":memory:");
  const ref = db.doc("rooms/room1");
  await ref.set({ ownerUid: "local", name: "General", turn: { state: "idle", speakerId: "atlas" } });
  const dotted = {};
  dotted["shared.note"] = "x";
  await assert.rejects(() => writeForUi(db, { op: "update", path: "rooms/room1", data: { shared: { note: "x" } } }), Forbidden);
  await assert.rejects(() => writeForUi(db, { op: "update", path: "rooms/room1", data: dotted }), Forbidden);
  await writeForUi(db, { op: "update", path: "rooms/room1", data: { name: "Salon" } });

  const saved = await db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    const applied = applySharedChange(data.shared, (board) => writeNote(board, { text: "But du salon", expectedVersion: 0, by: "human", now: 5 }));
    if (!applied.ok) return applied;
    tx.update(ref, { shared: applied.stored });
    return applied;
  });
  assert.equal(saved.ok, true);
  const after = (await ref.get()).data();
  assert.equal(after.name, "Salon");
  assert.equal(after.turn.speakerId, "atlas");
  assert.equal(after.shared.note, "But du salon");
  assert.equal(after.shared.noteVersion, 1);

  const stale = await db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    const applied = applySharedChange(data.shared, (board) => writeNote(board, { text: "Autre", expectedVersion: 0, by: "human", now: 6 }));
    if (!applied.ok) return applied;
    tx.update(ref, { shared: applied.stored });
    return applied;
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "stale");
  assert.equal((await ref.get()).data().shared.note, "But du salon");
  db.close();
});
