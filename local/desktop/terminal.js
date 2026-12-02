// La page du panneau : elle affiche ce que l'application lui donne (toujours en texte, jamais en HTML) et ne renvoie
// qu'une action et un identifiant.
const api = window.agoraTerminal;
const $ = (id) => document.getElementById(id);
const STATUS = { pending: "En attente de ta décision", running: "En cours…", succeeded: "Terminée : réussie", failed: "Terminée : échouée", refused: "Refusée : rien n'a été lancé", expired: "Expirée sans réponse : rien n'a été lancé", cancelled: "Annulée : rien n'a été lancé" };
const cards = new Map();

const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

/** Les caractères cachés arrivent déjà remplacés par un signalement, mis en évidence. */
function write(node, parts) {
  node.replaceChildren(...parts.map((p) => (p.mark ? el("span", { className: "mark", textContent: p.text }) : document.createTextNode(p.text))));
}

async function act(action, id) {
  const result = await api.act(action, id);
  $("message").textContent = result.ok ? "" : result.error;
  await render();
}

function button(label, action, id, primary) {
  const b = el("button", { type: "button", textContent: label, className: primary ? "primary" : "" });
  b.addEventListener("click", (event) => {
    // « Exécuter » ne répond qu'à un vrai clic : ni Entrée ni Espace ne valident.
    if (action === "run" && event.detail === 0) return;
    void act(action, id);
  });
  return b;
}

/** Une carte par commande, créée une fois puis mise à jour : un bouton ne disparaît pas sous le clic. */
function card(c) {
  const root = el("article");
  const title = el("p", { className: "soft" });
  const command = el("code");
  const cwd = el("div", { className: "cwd" });
  const reach = el("div", { className: "cwd" });
  const warnings = el("ul");
  const state = el("p", { className: "state" });
  const output = el("pre");
  const row = el("div", { className: "row" });
  const buttons = { run: button("Exécuter", "run", c.id, true), refuse: button("Refuser", "refuse", c.id), stop: button("Arrêter", "stop", c.id), share: button("Envoyer le résultat au bot", "share", c.id) };
  row.append(...Object.values(buttons));
  root.append(title, command, cwd, reach, warnings, state, output, row);
  write(title, [...c.bot, { text: " veut lancer", mark: false }]);
  write(command, c.command);
  write(cwd, [{ text: "dans le dossier ", mark: false }, ...c.cwd]);
  warnings.replaceChildren(...c.warnings.map((w) => el("li", { textContent: w })));
  return { root, state, output, buttons, reach, timer: 0 };
}

function update(view, c) {
  view.root.className = c.status;
  const code = c.status === "failed" && c.exitCode !== null ? ` (code ${c.exitCode})` : "";
  view.state.textContent = [STATUS[c.status] + code, c.note, c.shared ? "Résultat envoyé au bot." : ""].filter(Boolean).join(" — ");
  const done = c.status === "succeeded" || c.status === "failed";
  const text = c.output ? c.output + (c.truncated ? "\n[sortie coupée]" : "") : done ? "(aucune sortie)" : "";
  view.output.hidden = !text;
  if (view.output.textContent !== text) {
    view.output.textContent = text;
    view.output.scrollTop = view.output.scrollHeight;
  }
  view.buttons.run.hidden = view.buttons.refuse.hidden = c.status !== "pending";
  view.buttons.stop.hidden = c.status !== "running";
  view.buttons.share.hidden = !done || c.shared;
  clearTimeout(view.timer);
  view.buttons.run.disabled = c.armedIn > 0;
  if (c.armedIn > 0) view.timer = setTimeout(() => (view.buttons.run.disabled = false), c.armedIn);
}

function renderBots(bots) {
  if (bots.length === 0) return $("bots").replaceChildren(el("p", { className: "soft", textContent: "Aucun bot de cet ordinateur pour le moment." }));
  $("bots").replaceChildren(
    ...bots.map((bot) => {
      const row = el("div", { className: "bot" });
      const text = el("div");
      const name = el("strong");
      const folder = el("div", { className: "folder" });
      write(name, bot.name);
      write(folder, bot.folder ?? [{ text: "Non autorisé", mark: false }]);
      text.append(name, folder);
      row.append(text, button(bot.folder ? "Retirer" : "Autoriser…", bot.folder ? "disable" : "enable", bot.id));
      return row;
    }),
  );
}

function renderPaths(dirs) {
  $("paths").replaceChildren(
    ...dirs.map((dir, i) => {
      const row = el("div", { className: "bot" });
      const text = el("div", { className: "folder" });
      write(text, dir);
      row.append(text, button("Retirer", "removePath", String(i)));
      return row;
    }),
  );
}

let botsShown = "";
let pathsShown = "";

async function render() {
  const state = await api.state();
  $("empty").hidden = state.commands.length > 0;
  const seen = new Set();
  // La plus récente en haut.
  [...state.commands].reverse().forEach((c, i) => {
    seen.add(c.id);
    let view = cards.get(c.id);
    if (!view) cards.set(c.id, (view = card(c)));
    update(view, c);
    const at = $("commands").children[i];
    if (at !== view.root) $("commands").insertBefore(view.root, at ?? null);
  });
  for (const [id, view] of cards) {
    if (seen.has(id)) continue;
    view.root.remove();
    cards.delete(id);
  }
  const paths = JSON.stringify(state.pathDirs);
  if (paths !== pathsShown) {
    pathsShown = paths;
    renderPaths(state.pathDirs);
  }
  // Chaque carte rappelle, en toutes lettres, les dossiers que la commande peut atteindre en plus du système.
  const reach = state.pathDirs.length ? "Programmes aussi cherchés dans : " + state.pathDirs.map((d) => d.map((p) => p.text).join("")).join(", ") : "";
  for (const view of cards.values()) view.reach.textContent = reach;
  const bots = JSON.stringify(state.bots);
  if (bots !== botsShown) {
    botsShown = bots;
    renderBots(state.bots);
  }
}

$("addPath").addEventListener("click", () => void act("addPath", ""));
$("hide").addEventListener("click", () => void api.hide());
api.onChange(() => void render());
// Les bots se branchent sans passer par ce panneau : on relit de temps en temps.
setInterval(() => void render(), 3000);
void render();
