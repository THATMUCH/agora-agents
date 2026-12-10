/**
 * Client UI API must not read or write bridge secrets / room.bridge.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { DocDb, Forbidden, LOCAL_UID, readForUi, writeForUi } = createRequire(import.meta.url)("../dist/app/server.cjs");

test("uiApi refuses client writes to rooms/{id}.bridge", async () => {
  const db = new DocDb(":memory:");
  await db.doc("rooms/room1").set({ ownerUid: LOCAL_UID, name: "Demo", botIds: [] });
  await assert.rejects(
    () => writeForUi(db, { op: "update", path: "rooms/room1", data: { bridge: { enabled: true } } }),
    (err) => err instanceof Forbidden,
  );
});

test("uiApi refuses reading bridge_secrets", async () => {
  const db = new DocDb(":memory:");
  await db.doc("bridge_secrets/room1").set({ sealed: "nope", ownerUid: LOCAL_UID, provider: "telegram", updatedAt: 1 });
  await assert.rejects(
    () => readForUi(db, { path: "bridge_secrets/room1", doc: true }),
    (err) => err instanceof Forbidden,
  );
});
