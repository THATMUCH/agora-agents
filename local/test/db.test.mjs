// Base locale et réglages (après `npm run local:build`).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { DocDb, Settings, cleanSettings } = createRequire(import.meta.url)("../dist/app/server.cjs");

test("documents : set, fusion, chemins pointés, tri, filtre et limite comme le salon les attend", async () => {
  const db = new DocDb(":memory:");
  const rooms = db.collection("rooms");
  await rooms.doc("a").set({ ownerUid: "local", turn: { state: "idle", speakerId: null }, botIds: ["x"] });
  await rooms.doc("a").update({ "turn.state": "waiting_bot", "turn.speakerId": "x" });
  await rooms.doc("a").set({ turn: { instruction: "go" } }, { merge: true });
  assert.deepEqual((await rooms.doc("a").get()).data().turn, { state: "waiting_bot", speakerId: "x", instruction: "go" });
  await rooms.doc("b").set({ ownerUid: "local", turn: { state: "idle" }, skip: undefined });
  assert.equal("skip" in (await rooms.doc("b").get()).data(), false);
  const waiting = await rooms.where("ownerUid", "==", "local").where("turn.state", "==", "waiting_bot").get();
  assert.deepEqual(waiting.docs.map((d) => d.id), ["a"]);
  const msgs = rooms.doc("a").collection("messages");
  for (const [id, ts] of [["m2", 2], ["m1", 1], ["m3", 3]]) await msgs.doc(id).set({ ts });
  await msgs.doc("sans-date").set({ text: "?" });
  assert.deepEqual((await msgs.orderBy("ts", "desc").limit(2).get()).docs.map((d) => d.id), ["m3", "m2"]);
  assert.deepEqual((await msgs.orderBy("ts").get()).docs.map((d) => d.id), ["m1", "m2", "m3"]);
  assert.equal((await rooms.get()).docs.length, 2, "les sous-collections ne sont pas des salons");
  await assert.rejects(rooms.doc("absent").update({ a: 1 }), /introuvable/);
  assert.throws(() => rooms.doc("a/b"), /Chemin invalide/);
  assert.throws(() => db.runQuery("rooms", { where: [["x') OR 1=1 --", "y"]] }), /Champ invalide/);
  await assert.rejects(rooms.doc("a").update({ "__proto__.x": 1, ["constructor.y"]: 2 }), /Champ invalide/);
  db.close();
});

test("transactions et lots : tout ou rien, sans écriture intercalée, signaux de création après coup", async () => {
  const db = new DocDb(":memory:");
  const created = [];
  db.onCreated((path) => created.push(path));
  const ref = db.doc("users/local");
  await ref.set({ n: 0 });
  await Promise.all(
    Array.from({ length: 20 }, () =>
      db.runTransaction(async (tx) => {
        const n = (await tx.get(ref)).data().n;
        await new Promise((r) => setTimeout(r, 1));
        tx.update(ref, { n: n + 1 });
      }),
    ),
  );
  assert.equal((await ref.get()).data().n, 20);
  const batch = db.batch();
  batch.set(db.doc("rooms/z"), { a: 1 });
  batch.update(db.doc("rooms/absent"), { a: 1 });
  await assert.rejects(batch.commit(), /introuvable/);
  assert.equal((await db.doc("rooms/z").get()).exists, false);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(created, ["users/local"]);
  db.close();
});

test("les données restent après fermeture, dans un fichier lisible par toi seul", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salon-"));
  const file = join(dir, "salon.db");
  const first = new DocDb(file);
  await first.doc("rooms/general").set({ name: "Général" });
  first.close();
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const again = new DocDb(file);
  assert.equal((await again.doc("rooms/general").get()).data().name, "Général");
  again.close();
  rmSync(dir, { recursive: true, force: true });
});

test("clés d'IA : chiffrées sur le disque, jamais rendues, jamais envoyées à une autre adresse", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salon-"));
  const file = join(dir, "settings.json");
  const box = { encrypt: async (s) => Buffer.from(`scelle:${s}`).toString("base64"), decrypt: async (s) => Buffer.from(s, "base64").toString().slice(7) };
  const settings = new Settings(file, box);
  assert.equal(settings.key(), "");
  assert.equal(settings.view().provider, "none", "aucune IA tant que rien n'est choisi");
  assert.deepEqual(cleanSettings({ provider: "none", baseUrl: "http://exemple.test" }), { provider: "none", model: "", baseUrl: "" });
  const view = await settings.save({ provider: "openai", model: "m", baseUrl: "https://exemple.test/v1", key: "CLE-DE-TEST-123" });
  assert.equal(settings.key(), "CLE-DE-TEST-123");
  assert.doesNotMatch(JSON.stringify(view), /CLE-DE-TEST/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /CLE-DE-TEST/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  await settings.save({ provider: "openai", model: "autre", baseUrl: "https://exemple.test/v1" });
  assert.equal(settings.key(), "CLE-DE-TEST-123", "clé conservée tant que l'adresse ne change pas");
  await settings.save({ provider: "anthropic", key: "CLE-B" });
  await settings.save({ provider: "openai", model: "autre", baseUrl: "https://exemple.test/v1" });
  assert.equal(settings.key(), "CLE-DE-TEST-123", "plusieurs fournisseurs gardés");
  await settings.save({ provider: "openai", model: "autre", baseUrl: "https://ailleurs.test/v1" });
  assert.equal(settings.key(), "", "nouvelle adresse : la clé doit être saisie à nouveau");
  const local = await settings.save({ provider: "openai", model: "petit", baseUrl: "http://127.0.0.1:11434/v1" });
  assert.equal(local.providers.find((p) => p.id === "openai").needsKey, false);
  assert.ok(settings.key(), "un service sur cette machine marche sans clé");
  await assert.rejects(new Settings(file, null).save({ provider: "meta", key: "x" }), /trousseau/);
  assert.throws(() => cleanSettings({ provider: "openai", model: "m", baseUrl: "http://exemple.test/v1" }), /https/);
  assert.throws(() => cleanSettings({ provider: "openai", model: "m", baseUrl: "https://a:b@exemple.test" }), /identifiant/);
  assert.throws(() => cleanSettings({ provider: "autre" }), /inconnu/);
  rmSync(dir, { recursive: true, force: true });
});

test("trousseau lent ou refusé : rien ne se bloque, et la clé arrive quand il répond", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salon-"));
  const file = join(dir, "settings.json");
  await new Settings(file, { encrypt: async (s) => `x${s}`, decrypt: async (s) => s.slice(1) }).save({ provider: "meta", key: "CLE" });
  let answer;
  let asked = 0;
  const slow = new Settings(file, { encrypt: async () => "", decrypt: () => (asked++, new Promise((done) => (answer = done))) });
  assert.equal(slow.key(), "", "tant que le trousseau n'a pas répondu : pas de clé, pas d'attente");
  const first = slow.unlock();
  const second = slow.unlock();
  answer("CLE");
  assert.deepEqual([await first, await second, asked], [true, true, 1], "une seule demande au trousseau");
  assert.equal(slow.key(), "CLE");
  const denied = new Settings(file, { encrypt: async () => Promise.reject(new Error("non")), decrypt: async () => Promise.reject(new Error("non")) });
  assert.equal(await denied.unlock(), false);
  assert.match((await denied.test({ provider: "meta" })).message, /trousseau/);
  await assert.rejects(denied.save({ provider: "meta", key: "AUTRE" }), /trousseau/);
  rmSync(dir, { recursive: true, force: true });
});
