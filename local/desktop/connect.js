// Fenêtre « Connecter une IA ». Tout le texte passe par textContent : rien n'est interprété comme du HTML.
const api = window.agoraConnect;
const $ = (id) => document.getElementById(id);
let ai = "claude";
let state = null;
let seenFocus = 0;
const typed = { claude: "Claude", grokName: "", grokRole: "" };

const readable = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "");
const say = (text) => ($("message").textContent = text);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}
const text = (value, className = "") => el("p", { textContent: value, className });

async function act(action, ...args) {
  say("");
  try {
    await api.call(action, ...args);
  } catch (e) {
    say(readable(e));
  }
  await refresh();
}
const button = (label, onClick, { primary = false, disabled = false } = {}) => el("button", { type: "button", textContent: label, className: primary ? "primary" : "", disabled, onclick: onClick });

function step(number, title, status, ...content) {
  return el("li", { className: status }, el("h2", {}, el("span", { textContent: status === "done" ? "✓" : String(number) }), title), ...content);
}

function field(label, key) {
  const input = el("input", { value: typed[key], maxLength: 40, autocomplete: "off", spellcheck: false });
  input.dataset.key = key;
  input.addEventListener("input", () => (typed[key] = input.value));
  return el("label", {}, label, input);
}

function claudeSteps() {
  const { installed, session } = state.claude;
  const active = session.state === "on" || session.state === "starting";
  return [
    step(1, "Claude Code sur cet ordinateur", installed ? "done" : "", text(installed ? "Installé. L'application utilise ton compte Claude." : "Introuvable : installe Claude Code, puis rouvre cette fenêtre.")),
    step(
      2,
      "Mettre en ligne",
      !installed ? "todo" : session.state === "on" ? "done" : "",
      field("Nom du bot dans le salon", "claude"),
      el("div", { className: "row" }, active ? button("Arrêter", () => act("stop", "claude")) : button("Mettre en ligne", () => act("start", "claude", typed.claude), { primary: true, disabled: !installed })),
      text(session.state === "on" ? `En écoute sous le nom « ${session.name} ». Écris @${session.name} dans un salon.` : session.state === "starting" ? session.message || "Démarrage…" : session.message),
      text(`La session n'a que les outils du salon : ni fichiers, ni commandes, ni web. Elle consomme ton abonnement tant qu'elle écoute, et s'arrête après ${state.idleMinutes} minutes sans message.`, "warn"),
    ),
  ];
}

function museSteps() {
  const { installed, signedIn, signingIn, output } = state.muse;
  return [
    step(1, "Muse Code sur cet ordinateur", installed ? "done" : "", text(installed ? "Installé." : "Introuvable : installe Muse Code, puis rouvre cette fenêtre.")),
    step(
      2,
      "Se connecter à Muse (une seule fois)",
      !installed ? "todo" : signedIn ? "done" : "",
      text("L'application garde son propre profil Muse, sans tes autres serveurs. Tu approuves le code dans ton navigateur."),
      signedIn
        ? null
        : el("div", { className: "row" }, button(signingIn ? "En attente de ton accord…" : "Se connecter", () => act("museLogin"), { primary: true, disabled: !installed || signingIn }), output.includes("https://") ? button("Ouvrir la page", () => act("museOpenLogin")) : null),
      !signedIn && output ? el("pre", { textContent: output }) : null,
    ),
    step(3, "Mettre en ligne", "todo", text("Pas encore activé : il faut d'abord vérifier qu'une session Muse sans fenêtre reste limitée au salon. Pour l'instant, utilise « Connecter un bot » dans le salon.", "warn")),
  ];
}

function grokSteps() {
  const { tool, tunnel, bots, prepared } = state.grok;
  const copy = (label, shown, target, disabled = false) => el("div", { className: "copy" }, el("div", {}, el("strong", { textContent: `${label} : ` }), el("code", { textContent: shown })), button("Copier", () => act("copy", target).then(() => $("message").textContent || say(`${label} copié.`)), { disabled }));
  return [
    el("li", {}, text("Expérimental : le tunnel fonctionne, mais le branchement d'un bot Grok n'a pas encore abouti.", "warn")),
    step(1, "Outil de tunnel", tool ? "done" : "", text(tool ? "cloudflared est installé." : "Il manque l'outil gratuit « cloudflared » de Cloudflare. Dans un terminal : brew install cloudflared. Rouvre ensuite cette fenêtre.")),
    step(
      2,
      "Préparer un bot (un par bot Grok)",
      prepared ? "done" : "",
      field("Nom du bot", "grokName"),
      field("Rôle (facultatif)", "grokRole"),
      el("div", { className: "row" }, button("Préparer ce bot", () => act("prepareGrok", typed.grokName, typed.grokRole), { primary: true })),
      bots.length ? text(`Déjà préparés : ${bots.map((b) => b.name).join(", ")}. Préparer à nouveau un bot annule son ancien jeton.`) : null,
    ),
    step(
      3,
      "Ouvrir l'accès Internet",
      !tool ? "todo" : tunnel.state === "on" ? "done" : "",
      text("Ouvre une adresse publique vers la seule porte des bots : sans interface ni réglages, et seuls les bots préparés ici y entrent. Cloudflare voit passer les échanges. L'adresse change à chaque ouverture et peut mettre une à deux minutes à répondre.", "warn"),
      el("div", { className: "row" }, tunnel.state === "on" ? button("Couper l'accès", () => act("tunnel", false)) : button(tunnel.state === "starting" ? "Ouverture…" : "Ouvrir l'accès", () => act("tunnel", true), { primary: true, disabled: !tool || tunnel.state === "starting" })),
      text(tunnel.message),
    ),
    step(
      4,
      "Coller dans Grok Bot",
      prepared && tunnel.state === "on" ? "" : "todo",
      text("Dans Grok Bot, ajoute un connecteur personnalisé « Remote HTTPS » avec ces valeurs, puis envoie la consigne au bot."),
      prepared ? copy("Nom du connecteur", prepared.connector, "connector") : text("Prépare d'abord un bot (étape 2)."),
      prepared ? copy("Adresse", tunnel.url || "ouvre l'accès (étape 3)", "url", !tunnel.url) : null,
      prepared ? copy("En-tête Authorization", "Bearer •••••• (copié sans être affiché)", "header") : null,
      prepared ? copy("Consigne", `pour ${prepared.name}`, "prompt") : null,
    ),
  ];
}

function render() {
  if (!state) return;
  for (const b of document.querySelectorAll("[data-ai]")) b.setAttribute("aria-pressed", String(b.dataset.ai === ai));
  // On garde le curseur dans le champ en cours de saisie.
  const focused = document.activeElement?.dataset?.key;
  const caret = focused ? document.activeElement.selectionStart : 0;
  $("steps").replaceChildren(...(ai === "claude" ? claudeSteps() : ai === "muse" ? museSteps() : grokSteps()));
  if (focused) {
    const input = document.querySelector(`input[data-key="${focused}"]`);
    input?.focus();
    input?.setSelectionRange(caret, caret);
  }
}

async function refresh() {
  try {
    state = await api.call("state");
    // L'orchestrateur a ouvert la fenêtre pour une IA précise : on montre son onglet (une seule fois).
    if (state.focus && state.focus.n !== seenFocus) {
      seenFocus = state.focus.n;
      ai = state.focus.ai;
    }
    render();
  } catch (e) {
    say(readable(e));
  }
}

for (const b of document.querySelectorAll("[data-ai]")) {
  b.addEventListener("click", () => {
    ai = b.dataset.ai;
    say("");
    render();
  });
}
api.onChange(() => void refresh());
void refresh();
