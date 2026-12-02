// Le panneau des commandes : qui peut lui parler, ce qu'il montre, et ce qu'il refuse de lancer.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { ARM_MS, ExtraPath, isFromPanel, PanelController, Terminal } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));

const project = realpathSync(mkdtempSync(join(tmpdir(), "salon-panneau-")));
const terminals = [];
after(() => {
  terminals.forEach((t) => t.close());
  rmSync(project, { recursive: true, force: true });
});

function make({ folder = project } = {}) {
  let now = 1_000_000;
  const clock = () => now;
  const terminal = new Terminal({ env: {}, path: () => "/usr/bin:/bin", now: clock });
  terminals.push(terminal);
  const asked = [];
  const panel = new PanelController({
    terminal,
    now: clock,
    bots: async () => [{ id: "atlas", name: "At‮las" }],
    pickFolder: async (name) => (asked.push(name), folder),
  });
  return { terminal, panel, asked, pass: (ms) => (now += ms) };
}

test("seul le cadre principal de la page du panneau peut parler à l'application", () => {
  const page = "file:///app/terminal.html";
  const good = { samePanel: true, mainFrame: true, url: page };
  assert.equal(isFromPanel(good, page), true);
  for (const wrong of [{ samePanel: false }, { mainFrame: false }, { url: "http://127.0.0.1:4517/" }, { url: `${page}?x` }, { url: "file:///app/settings.html" }, { url: "" }]) {
    assert.equal(isFromPanel({ ...good, ...wrong }, page), false, JSON.stringify(wrong));
  }
});

test("autoriser un bot passe par le choix d'un dossier, et seulement pour un bot connu", async () => {
  const { terminal, panel, asked } = make();
  assert.equal((await panel.act("enable", "inconnu")).ok, false);
  assert.deepEqual(asked, []);
  assert.equal((await panel.act("enable", "atlas")).ok, true);
  assert.equal(terminal.folderOf("atlas"), project);
  assert.equal((await panel.act("disable", "atlas")).ok, true);
  assert.equal(terminal.folderOf("atlas"), null);
  const gaveUp = make({ folder: null });
  assert.equal((await gaveUp.panel.act("enable", "atlas")).ok, true);
  assert.equal(gaveUp.terminal.folderOf("atlas"), null);
});

test("« Exécuter » ne répond ni panneau caché, ni juste après son apparition", async () => {
  const { terminal, panel, pass } = make();
  terminal.enable("atlas", project);
  const { value: id } = terminal.propose({ botId: "atlas", botName: "Atlas", command: "true", cwd: project });
  pass(10 * ARM_MS);
  assert.equal((await panel.act("run", id)).ok, false, "caché");
  panel.shown();
  assert.equal((await panel.state()).commands[0].armedIn, ARM_MS);
  pass(ARM_MS - 1);
  assert.equal((await panel.act("run", id)).ok, false);
  assert.equal(terminal.statusFor("atlas", id).status, "pending");
  pass(1);
  assert.equal((await panel.act("run", id)).ok, true);
});

test("une nouvelle proposition arrive désarmée dans un panneau déjà ouvert ; refuser répond tout de suite", async () => {
  const { terminal, panel, pass } = make();
  terminal.enable("atlas", project);
  panel.shown();
  pass(10 * ARM_MS);
  const { value: id } = terminal.propose({ botId: "atlas", botName: "Atlas", command: "true", cwd: project });
  assert.equal((await panel.act("run", id)).ok, false);
  assert.equal((await panel.act("refuse", id)).ok, true);
  assert.equal((await panel.act("format", id)).ok, false);
});

test("l'état montre les caractères cachés et la sortie sans séquences de terminal", async () => {
  const { terminal, panel, pass } = make();
  terminal.enable("atlas", project);
  panel.shown();
  const { value: id } = terminal.propose({ botId: "atlas", botName: "At‮las", command: "printf '\\033[31mrouge\\033[0m'", cwd: project });
  pass(ARM_MS);
  await panel.act("run", id);
  for (let i = 0; i < 200 && terminal.list()[0].status === "running"; i++) await new Promise((r) => setTimeout(r, 25));
  const state = await panel.state();
  assert.deepEqual(state.bots[0].name.map((p) => p.text).join(""), "At⟨U+202E⟩las");
  assert.equal(state.commands[0].bot.some((p) => p.mark), true);
  assert.equal(state.commands[0].output, "rouge");
});

test("les dossiers d'outils : choisis par l'humain, montrés en entier, retirés par position, jamais par la page", async () => {
  const extra = new ExtraPath();
  const terminal = new Terminal({ env: {}, path: () => "/usr/bin:/bin", extraPath: () => extra.list() });
  terminals.push(terminal);
  let picked = project;
  const panel = new PanelController({ terminal, bots: async () => [], pickFolder: async () => null, extraPath: extra, pickPathFolder: async () => picked });
  assert.deepEqual((await panel.state()).pathDirs, []);
  assert.equal((await panel.act("addPath", "")).ok, true);
  assert.equal((await panel.state()).pathDirs.map((d) => d.map((p) => p.text).join("")).join(), project);
  picked = null; // l'humain renonce
  assert.equal((await panel.act("addPath", "")).ok, true);
  assert.equal(extra.list().length, 1);
  picked = "/chemin/qui/n/existe/pas";
  assert.equal((await panel.act("addPath", "")).ok, false);
  for (const bad of ["x", "-1", "999", "../1", "0 "]) assert.equal((await panel.act("removePath", bad)).ok === true && extra.list().length === 0, false, bad);
  assert.equal((await panel.act("removePath", "0")).ok, true);
  assert.deepEqual(extra.list(), []);
  // Sans réglage branché (ancien appel), l'action n'existe pas.
  const plain = new PanelController({ terminal, bots: async () => [], pickFolder: async () => null });
  assert.equal((await plain.act("addPath", "")).ok, false);
  assert.deepEqual((await plain.state()).pathDirs, []);
});
