// Le moteur des commandes (docs/TERMINAL.md) : rien ne démarre sans `run`, une seule fois, dans le dossier autorisé,
// avec un environnement réduit, et la sortie ne repart au bot que sur demande.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { ExtraPath, MAX_EXTRA_PATH_DIRS, extraPathDir, Terminal, checkCommand, commandEnv, folderWithin, outputForBot, sanitizePath, escapeCommandText, safeOutput, mayRunStatus, commandFeatureEnabled, safeJsonStringify } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));

const root = realpathSync(mkdtempSync(join(tmpdir(), "salon-terminal-")));
const project = join(root, "projet");
const outside = join(root, "ailleurs");
for (const dir of [project, join(project, "src"), outside]) mkdirSync(dir);
writeFileSync(join(project, "fichier.txt"), "x");
symlinkSync(outside, join(project, "sortie"));
const terminals = [];
after(() => {
  terminals.forEach((t) => t.close());
  rmSync(root, { recursive: true, force: true });
});

const BASE_ENV = { HOME: root, USER: "moi", LANG: "C", AI_API_KEY: "cle-a-ne-pas-transmettre", AGORA_TOKEN: "jeton", GITHUB_TOKEN: "jeton" };

function make(options = {}) {
  let now = 1_000_000;
  const terminal = new Terminal({ env: BASE_ENV, path: () => "/usr/bin:/bin", now: () => now, ...options, limits: { graceMs: 100, ...options.limits } });
  terminals.push(terminal);
  assert.equal(terminal.enable("atlas", project).ok, true);
  return { terminal, pass: (ms) => (now += ms) };
}
const ask = (terminal, command, extra = {}) => terminal.propose({ botId: "atlas", botName: "Atlas", command, cwd: project, ...extra });
const of = (terminal, id) => terminal.list().find((c) => c.id === id);
const until = async (what, probe) => {
  for (let i = 0; i < 200; i++) {
    if (probe()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`attente dépassée : ${what}`);
};
const finished = async (terminal, id) => {
  await until("fin de la commande", () => !["pending", "running"].includes(of(terminal, id).status));
  return of(terminal, id);
};
/** Propose puis lance, comme un clic dans le panneau, et attend la fin. */
const execute = async (terminal, command, extra) => {
  const proposed = ask(terminal, command, extra);
  assert.equal(proposed.ok, true, proposed.error);
  assert.equal(terminal.run(proposed.value).ok, true);
  return finished(terminal, proposed.value);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("règles", () => {
  test("une ligne, rien de caché, aucun secret ; le texte accepté n'est pas retouché", () => {
    assert.deepEqual(checkCommand("  git status  "), { ok: true, value: "  git status  " });
    assert.equal(checkCommand("echo été").ok, true);
    for (const bad of ["", "   ", 12, "ls\nrm x", "ls\r", "ls\trm", "l​s", "echo ‮abc", "rm -rf", "ls rm", "ls\0", "x".repeat(2001), `curl -H sk-${"a".repeat(24)}`]) {
      assert.equal(checkCommand(bad).ok, false, JSON.stringify(bad));
    }
  });

  test("le dossier réel doit être dans celui autorisé", () => {
    assert.deepEqual(folderWithin(project, project), { ok: true, value: project });
    assert.deepEqual(folderWithin(project, join(project, "src", "..", "src")), { ok: true, value: join(project, "src") });
    assert.deepEqual(folderWithin(project, undefined), { ok: true, value: project }, "cwd omitted defaults to the allowed folder");
    assert.deepEqual(folderWithin(project, null), { ok: true, value: project });
    assert.deepEqual(folderWithin(project, ""), { ok: true, value: project });
    for (const bad of [root, outside, join(project, ".."), join(project, "sortie"), "projet", join(project, "absent"), join(project, "fichier.txt"), "/"]) {
      assert.equal(folderWithin(project, bad).ok, false, String(bad));
    }
    assert.equal(folderWithin("/", project).ok, false, "allowed root `/` is rejected");
    mkdirSync(`${project}-voisin`);
    assert.equal(folderWithin(project, `${project}-voisin`).ok, false, "un nom qui commence pareil n'est pas dedans");
    mkdirSync(join(project, "..cache"));
    assert.equal(folderWithin(project, join(project, "..cache")).ok, true);
  });

  test("environnement : liste fermée, PATH assaini, secrets exclus", () => {
    assert.deepEqual(commandEnv(BASE_ENV, "/bin"), { HOME: root, USER: "moi", LANG: "C", PATH: "/bin" });
    const dirty = commandEnv(
      { ...BASE_ENV, OPENAI_API_KEY: "sk-x", ANTHROPIC_API_KEY: "sk-a", FIREBASE_TOKEN: "fb", MY_SECRET: "nope" },
      "/home/me/bin:.:/usr/bin:/bin:/tmp/evil:",
    );
    assert.deepEqual(dirty, { HOME: root, USER: "moi", LANG: "C", PATH: "/usr/bin:/bin" });
    assert.equal(sanitizePath("/opt/homebrew/bin:/usr/local/bin:."), "/opt/homebrew/bin:/usr/local/bin");
    assert.equal(sanitizePath("/evil:/opt/homebrew/bin"), "/opt/homebrew/bin");
  });

  test("sortie pour le bot : sans séquences de terminal, retenue si elle ressemble à un secret", () => {
    assert.deepEqual(outputForBot("\u001b[32mok\u001b[0m \u001b]0;titre\u0007fin"), { ok: true, value: "ok fin" });
    assert.equal(outputForBot(`clé sk-${"b".repeat(24)}`).ok, false);
    assert.equal(outputForBot(`sk-\u001b[1m${"b".repeat(24)}`).ok, false, "une couleur au milieu ne cache pas la clé");
    assert.match(safeOutput("\u001b[31mx\u001b[0m\n"), /\\u000a/);
    assert.equal(escapeCommandText("\\u001b[31mfake"), "\\\\u001b[31mfake");
    assert.doesNotMatch(safeJsonStringify({ output: "a\u001b[0mb" }), /\u001b/);
  });
});

describe("rien sans clic", () => {
  test("une proposition ne lance rien ; seul `run` le fait, une seule fois", async () => {
    const { terminal } = make();
    const marker = join(project, "preuve");
    const { value: id } = ask(terminal, `echo une >> ${marker}`);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(existsSync(marker), false);
    assert.equal(terminal.statusFor("atlas", id).status, "pending");
    assert.equal(terminal.run(id).ok, true);
    assert.equal(terminal.run(id).ok, false);
    assert.equal((await finished(terminal, id)).status, "succeeded");
    assert.equal(terminal.run(id).ok, false);
    assert.equal(readFileSync(marker, "utf8"), "une\n");
  });

  test("la chaîne exécutée est celle affichée, dans le dossier affiché", async () => {
    const { terminal } = make();
    const done = await execute(terminal, `printf '[%s]' "a  b"; pwd`, { cwd: join(project, "src") });
    assert.equal(done.command, `printf '[%s]' "a  b"; pwd`);
    assert.equal(done.cwd, join(project, "src"));
    assert.equal(done.output, `[a  b]${join(project, "src")}\n`);
  });

  test("refusée, expirée ou oubliée : elle ne tourne plus", () => {
    const { terminal, pass } = make();
    const first = ask(terminal, "true").value;
    assert.equal(terminal.refuse(first).ok, true);
    assert.equal(terminal.run(first).ok, false);
    assert.equal(terminal.statusFor("atlas", first).status, "refused");
    const second = ask(terminal, "true").value;
    pass(2 * 60_000);
    assert.equal(terminal.run(second).ok, false);
    assert.equal(terminal.statusFor("atlas", second).status, "expired");
    assert.equal(mayRunStatus("expired"), false);
    assert.equal(mayRunStatus("cancelled"), false);
    const restarted = make().terminal;
    assert.equal(restarted.run(second).ok, false);
    assert.equal(restarted.statusFor("atlas", second), null);
  });

  test("expired and cancelled never run, are logged, and are relayed with exitCode", () => {
    const { terminal, pass } = make();
    const settled = [];
    terminal.onSettled((c) => settled.push(c.status));
    const marker = join(project, "ne-doit-pas");
    const expiredId = ask(terminal, `echo bad >> ${marker}`).value;
    pass(2 * 60_000);
    assert.equal(terminal.run(expiredId).ok, false);
    assert.equal(existsSync(marker), false);
    assert.deepEqual(terminal.statusFor("atlas", expiredId), { id: expiredId, status: "expired", exitCode: null });
    assert.ok(terminal.settledLog().some((c) => c.id === expiredId && c.status === "expired"));
    assert.ok(settled.includes("expired"));

    const cancelledId = ask(terminal, `echo bad >> ${marker}`).value;
    terminal.disable("atlas");
    assert.equal(terminal.run(cancelledId).ok, false);
    assert.equal(existsSync(marker), false);
    assert.equal(terminal.statusFor("atlas", cancelledId).status, "cancelled");
    assert.ok(settled.includes("cancelled"));
    assert.ok(terminal.settledLog().some((c) => c.id === cancelledId && c.status === "cancelled"));
  });

  test("cwd is optional and defaults to the allowed workspace", () => {
    const { terminal } = make();
    const proposed = terminal.propose({ botId: "atlas", botName: "Atlas", command: "pwd" });
    assert.equal(proposed.ok, true);
    assert.equal(of(terminal, proposed.value).cwd, project);
  });

  test("feature gate: cloud and remote MCP stay off", () => {
    assert.equal(commandFeatureEnabled({ runtime: "cloud", hasPanel: true, commandsPortAttached: true }), false);
    assert.equal(commandFeatureEnabled({ runtime: "local", hasPanel: true, commandsPortAttached: false }), false);
    assert.equal(commandFeatureEnabled({ runtime: "local", hasPanel: true, commandsPortAttached: true }), true);
  });

  test("une copie modifiée par le panneau ne change rien", async () => {
    const { terminal } = make();
    const { value: id } = ask(terminal, "echo vrai");
    Object.assign(of(terminal, id), { command: "echo faux", cwd: outside });
    terminal.run(id);
    assert.equal((await finished(terminal, id)).output, "vrai\n");
  });
});

describe("qui, où, combien", () => {
  test("bot non activé, désactivé ou dossier hors liste : refus", () => {
    const { terminal } = make();
    assert.equal(ask(terminal, "true", { botId: "nova" }).ok, false);
    assert.equal(ask(terminal, "true", { cwd: outside }).ok, false);
    assert.equal(ask(terminal, "true", { cwd: join(project, "sortie") }).ok, false);
    const { value: id } = ask(terminal, "true");
    terminal.disable("atlas");
    assert.equal(terminal.statusFor("atlas", id).status, "cancelled");
    assert.equal(terminal.run(id).ok, false);
    assert.equal(ask(terminal, "true").ok, false);
  });

  test("un dossier remplacé par un lien après la proposition annule la commande", () => {
    const { terminal } = make();
    const moving = join(project, "mouvant");
    mkdirSync(moving);
    const { value: id } = ask(terminal, "touch trace", { cwd: moving });
    renameSync(moving, `${moving}-avant`);
    symlinkSync(outside, moving);
    assert.equal(terminal.run(id).ok, false);
    assert.equal(of(terminal, id).status, "cancelled");
    assert.equal(existsSync(join(outside, "trace")), false);
  });

  test("une proposition par bot, une exécution à la fois, dix propositions par tranche de dix minutes", async () => {
    const { terminal, pass } = make();
    terminal.enable("nova", project);
    const slow = ask(terminal, "sleep 5").value;
    assert.equal(ask(terminal, "true").ok, false);
    const other = ask(terminal, "true", { botId: "nova" }).value;
    terminal.run(slow);
    assert.equal(terminal.run(other).ok, false);
    assert.equal(of(terminal, other).status, "pending", "elle attend son tour");
    assert.equal(terminal.statusFor("nova", slow), null, "un bot ne voit pas les commandes des autres");
    terminal.stop(slow);
    await finished(terminal, slow);
    assert.equal(terminal.run(other).ok, true);
    await finished(terminal, other);
    for (let i = 1; i < 10; i++) terminal.refuse(ask(terminal, "true").value);
    assert.equal(ask(terminal, "true").ok, false);
    pass(10 * 60_000);
    assert.equal(ask(terminal, "true").ok, true);
  });

  test("pas proposé sous Windows", () => {
    const terminal = new Terminal({ env: BASE_ENV, path: () => "", platform: "win32" });
    assert.equal(terminal.available, false);
    assert.equal(terminal.enable("atlas", project).ok, false);
    assert.equal(ask(terminal, "true").ok, false);
  });
});

describe("exécution et sortie", () => {
  test("aucune clé de l'application dans l'environnement", async () => {
    const { terminal } = make();
    const done = await execute(terminal, "env");
    assert.match(done.output, /^USER=moi$/m);
    assert.doesNotMatch(done.output, /AI_API_KEY|AGORA_TOKEN|GITHUB_TOKEN|cle-a-ne-pas-transmettre/);
  });

  test("le bot n'a que le résultat tant que la sortie n'est pas envoyée", async () => {
    const { terminal } = make();
    const done = await execute(terminal, "echo visible; echo erreur >&2; exit 3");
    assert.equal(done.status, "failed");
    assert.equal(done.exitCode, 3);
    assert.match(done.output, /visible/);
    assert.match(done.output, /erreur/);
    assert.deepEqual(terminal.statusFor("atlas", done.id), { id: done.id, status: "failed", exitCode: 3 });
    assert.equal(terminal.share(done.id).ok, true);
    assert.match(terminal.statusFor("atlas", done.id).output, /visible/);
  });

  test("une sortie qui ressemble à un secret n'est pas envoyée", async () => {
    const { terminal } = make();
    const done = await execute(terminal, "printf 'sk-%s' aaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(terminal.share(done.id).ok, false);
    assert.equal(terminal.statusFor("atlas", done.id).output, undefined);
  });

  test("sortie coupée à la limite", async () => {
    const { terminal } = make({ limits: { outputBytes: 10 } });
    const done = await execute(terminal, "printf '0123456789abcdef'");
    assert.equal(done.output, "0123456789");
    assert.equal(done.truncated, true);
  });

  test("arrêt à la demande et à la durée maximale, même si la commande ignore l'arrêt poli", async () => {
    const { terminal } = make();
    const { value: id } = ask(terminal, "trap '' TERM; echo prêt; sleep 30");
    terminal.run(id);
    assert.equal(terminal.share(id).ok, false, "rien à envoyer pendant l'exécution");
    await until("démarrage", () => of(terminal, id).output.includes("prêt"));
    assert.equal(terminal.stop(id).ok, true);
    const stopped = await finished(terminal, id);
    assert.equal(stopped.status, "failed");
    assert.match(stopped.note, /demande/);
    const short = make({ limits: { runMs: 100 } }).terminal;
    assert.match((await execute(short, "sleep 30")).note, /durée maximale/);
  });

  test("un processus laissé en arrière-plan est arrêté avec la commande", async () => {
    const { terminal } = make();
    const done = await execute(terminal, "sleep 30 & echo $!");
    const pid = Number(done.output.trim());
    assert.ok(pid > 0);
    await until("fin du processus laissé derrière", () => !alive(pid));
  });

  test("fermer l'application tue ce qui tourne et oublie tout", async () => {
    const { terminal } = make();
    const { value: id } = ask(terminal, "echo $$; sleep 30");
    terminal.run(id);
    await until("démarrage", () => of(terminal, id).output.trim() !== "");
    const pid = Number(of(terminal, id).output.trim());
    terminal.close();
    await until("fin du processus", () => !alive(pid));
    assert.deepEqual(terminal.list(), []);
    assert.equal(terminal.folderOf("atlas"), null);
  });
});

describe("dossiers d'outils ajoutés au PATH par l'humain", () => {
  const tools = join(root, "outils");
  mkdirSync(tools);
  chmodSync(tools, 0o755);
  writeFileSync(join(tools, "mon-outil"), "#!/bin/sh\necho outil-trouve\n", { mode: 0o755 });

  test("un dossier doit être absolu, réel, et fermé aux autres comptes", () => {
    assert.equal(extraPathDir(tools).ok, true);
    for (const bad of ["", ".", "outils", join(root, "absent"), join(tools, "mon-outil"), "/", 12, null]) assert.equal(extraPathDir(bad).ok, false, String(bad));
    const open = join(root, "ouvert");
    mkdirSync(open);
    chmodSync(open, 0o777);
    assert.equal(extraPathDir(open).ok, false);
    const group = join(root, "groupe");
    mkdirSync(group);
    chmodSync(group, 0o775);
    assert.equal(extraPathDir(group).ok, false);
  });

  test("sans ajout, la commande ne trouve pas l'outil ; avec, elle le trouve, et le reste de l'environnement ne change pas", async () => {
    const without = make();
    assert.equal((await execute(without.terminal, "mon-outil")).status, "failed");
    const extra = new ExtraPath();
    assert.equal(extra.add(tools).ok, true);
    const { terminal } = make({ extraPath: () => extra.list() });
    const done = await execute(terminal, "mon-outil");
    assert.equal(done.status, "succeeded");
    assert.match(done.output, /outil-trouve/);
    const env = commandEnv(BASE_ENV, "/usr/bin:/bin", [tools, join(root, "absent"), "relatif"]);
    assert.deepEqual(env.PATH.split(":").slice(-1), [tools]);
    assert.equal(env.AI_API_KEY, undefined);
    assert.equal(env.GITHUB_TOKEN, undefined);
  });

  test("un dossier devenu modifiable par d'autres est ignoré au lancement", () => {
    const later = join(root, "plus-tard");
    mkdirSync(later);
    chmodSync(later, 0o755);
    const extra = new ExtraPath();
    assert.equal(extra.add(later).ok, true);
    chmodSync(later, 0o777);
    assert.equal(commandEnv(BASE_ENV, "/usr/bin:/bin", extra.list()).PATH.includes(later), false);
  });

  test("la liste : sans doublon, bornée, retrait par position", () => {
    const extra = new ExtraPath();
    assert.equal(extra.add(tools).ok, true);
    assert.equal(extra.add(tools).ok, true);
    assert.deepEqual(extra.list(), [tools]);
    extra.remove(5);
    extra.remove(-1);
    extra.remove(0.5);
    assert.deepEqual(extra.list(), [tools]);
    extra.remove(0);
    assert.deepEqual(extra.list(), []);
    for (let i = 0; i < MAX_EXTRA_PATH_DIRS; i++) {
      const dir = join(root, `lot-${i}`);
      mkdirSync(dir);
      chmodSync(dir, 0o755);
      assert.equal(extra.add(dir).ok, true);
    }
    assert.equal(extra.add(tools).ok, false);
  });
});
