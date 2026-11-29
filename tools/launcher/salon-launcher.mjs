#!/usr/bin/env node
// Lanceur local du Salon des agents : réveille ou endort tes bots depuis le chat.
// Aucune dépendance (Node 18+). Le serveur dit seulement « réveille le bot X » : la commande exécutée vient
// UNIQUEMENT du fichier de config de cette machine, jamais du réseau. Aucun secret n'est affiché ni écrit dans le salon.
//
//   node salon-launcher.mjs            lance le lanceur (laisse-le tourner, ex. dans un onglet du terminal)
//   node salon-launcher.mjs --init     crée ~/.salon-launcher.json à compléter
//
// ~/.salon-launcher.json :
// {
//   "url": "https://<your-project>.web.app",
//   "token": "sal_…",                       // generated in the room (« Connect a bot » > Wake helper)
//   "bots": {
//     "claude-code-salon": { "cwd": "/chemin/du/projet", "command": ["claude", "-p", "<message d'écoute>"] },
//     "muse-code-salon":   { "cwd": "/chemin/du/projet", "command": ["muse", "-p", "<message d'écoute>"] }
//   }
// }
// La clé d'un bot est son identifiant (visible dans le salon). Chaque bot doit déjà être connecté dans son dossier
// (claude mcp add … / muse mcp login …), exactement comme pour une session normale.

import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const CONFIG = process.env.SALON_LAUNCHER_CONFIG || join(homedir(), ".salon-launcher.json");
const LOG = join(homedir(), ".salon-launcher.log");
const POLL_MS = 5000;

const log = (msg) => {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  try {
    appendFileSync(LOG, line + "\n");
  } catch {}
};

if (process.argv.includes("--init")) {
  if (existsSync(CONFIG)) {
    console.log(`${CONFIG} existe déjà : je n'y touche pas.`);
  } else {
    mkdirSync(dirname(CONFIG), { recursive: true });
    writeFileSync(
      CONFIG,
      JSON.stringify(
        {
          url: "https://YOUR-PROJECT.web.app",
          token: "sal_COLLE_ICI_LE_JETON_DU_LANCEUR",
          bots: {
            "identifiant-du-bot": { cwd: "/chemin/du/projet", command: ["claude", "-p", "Boucle sur next_turn du serveur salon et réponds avec post à chaque tour."] },
          },
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
    console.log(`Config créée : ${CONFIG}. Complète le jeton et tes bots, puis relance sans --init.`);
  }
  process.exit(0);
}

if (!existsSync(CONFIG)) {
  console.error(`Pas de config. Lance d'abord : node salon-launcher.mjs --init  (fichier : ${CONFIG})`);
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
// L'application de bureau fournit elle-même l'adresse et le jeton (variables d'environnement) ; seuls « bots » viennent du fichier.
const base = String(process.env.SALON_LAUNCHER_URL || cfg.url || "").replace(/\/+$/, "");
const token = String(process.env.SALON_LAUNCHER_TOKEN || cfg.token || "");
if (!base.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error("Config : « url » doit être l'adresse https du salon.");
  process.exit(1);
}
if (!/^sal_[0-9a-f]{48}$/.test(token)) {
  console.error("Config : « token » manquant ou invalide (génère-le dans le salon).");
  process.exit(1);
}

const api = async (path, init = {}) => {
  const res = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  if (res.status === 401) throw new Error("jeton refusé : génère-en un nouveau dans le salon");
  if (!res.ok) throw new Error(`serveur : ${res.status}`);
  return res.json();
};
const ack = (w, state, error) =>
  api("/launcher/ack", { method: "POST", body: JSON.stringify({ botId: w.botId, requestedAt: w.requestedAt, state, ...(error ? { error } : {}) }) }).catch((e) => log(`accusé non envoyé (${e.message})`));

/** Sessions démarrées par ce lanceur : botId -> processus */
const running = new Map();

function start(w) {
  const bot = cfg.bots?.[w.botId];
  if (!bot || !Array.isArray(bot.command) || bot.command.length === 0 || !bot.cwd) {
    log(`${w.name} : pas de commande dans la config pour « ${w.botId} »`);
    return ack(w, "failed", `Pas de commande pour « ${w.botId} » dans le fichier de config du lanceur`);
  }
  if (running.has(w.botId)) {
    log(`${w.name} : déjà lancé`);
    return ack(w, "started");
  }
  try {
    const [cmd, ...args] = bot.command;
    // Le bot lancé ne reçoit jamais le jeton du lanceur.
    const { SALON_LAUNCHER_TOKEN: _hidden, ...env } = process.env;
    const child = spawn(cmd, args, { cwd: bot.cwd, stdio: ["ignore", "ignore", "ignore"], env });
    running.set(w.botId, child);
    child.on("error", (e) => {
      running.delete(w.botId);
      log(`${w.name} : échec du démarrage (${e.code || e.message})`);
      ack(w, "failed", `Démarrage impossible : ${e.code === "ENOENT" ? `« ${cmd} » introuvable (dossier ou commande)` : "voir ~/.salon-launcher.log"}`);
    });
    child.on("spawn", () => {
      log(`${w.name} : session démarrée (pid ${child.pid})`);
      ack(w, "started");
    });
    child.on("exit", (code) => {
      running.delete(w.botId);
      log(`${w.name} : session terminée (code ${code})`);
    });
  } catch (e) {
    log(`${w.name} : ${e.message}`);
    return ack(w, "failed", "Démarrage impossible");
  }
}

function stop(w) {
  const child = running.get(w.botId);
  if (child) child.kill("SIGTERM");
  log(`${w.name} : ${child ? "arrêt demandé" : "rien à arrêter (session non lancée par ce lanceur)"}`);
  return ack(w, "stopped");
}

log(`Lanceur prêt (${Object.keys(cfg.bots || {}).length} bot(s) configuré(s)). Ctrl+C pour quitter.`);
let busy = false;
const tick = async () => {
  if (busy) return;
  busy = true;
  try {
    const { pending } = await api("/launcher/poll");
    for (const w of pending) await (w.action === "start" ? start(w) : stop(w));
  } catch (e) {
    log(`attente : ${e.message}`);
  } finally {
    busy = false;
  }
};
setInterval(tick, POLL_MS);
tick();

const bye = () => {
  for (const c of running.values()) c.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", bye);
process.on("SIGTERM", bye);
