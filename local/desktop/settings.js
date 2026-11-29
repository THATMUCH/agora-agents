const $ = (id) => document.getElementById(id);
const api = window.agoraSettings;
let view;

const say = (text) => ($("status").textContent = text);
const current = () => view.providers.find((p) => p.id === $("provider").value);
const input = (extra = {}) => ({ provider: $("provider").value, model: $("model").value, baseUrl: $("baseUrl").value, key: $("key").value, ...extra });
// Les erreurs venues de l'application arrivent préfixées par le nom du canal : on ne garde que la phrase.
const readable = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "");

function show() {
  const p = current();
  $("model").value = p.model;
  $("baseUrl").value = p.baseUrl;
  $("key").value = "";
  $("key").placeholder = p.hasKey ? "Clé enregistrée (laisse vide pour la garder)" : p.needsKey ? "Colle ta clé ici" : "Aucune clé nécessaire sur cette machine";
  $("keyNote").textContent = view.canStoreKeys ? "La clé est chiffrée avec le trousseau du système et n'est plus jamais affichée." : "Le trousseau du système est indisponible : aucune clé ne peut être enregistrée.";
  $("forget").disabled = !p.hasKey;
  for (const field of ["model", "baseUrl", "key"]) $(field).disabled = p.id === "none";
  if (p.id === "none") $("key").placeholder = "Aucune clé nécessaire";
}

function load(next) {
  view = next;
  $("title").textContent = `L'IA de ${view.agentName}`;
  $("provider").replaceChildren(...view.providers.map((p) => new Option(p.label, p.id)));
  $("provider").value = view.provider;
  show();
}

$("provider").addEventListener("change", () => {
  show();
  say("");
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    load(await api.save(input()));
    say(`Réglages enregistrés. ${view.agentName} les utilise dès le prochain message.`);
  } catch (error) {
    say(readable(error));
  }
});

$("test").addEventListener("click", async () => {
  say("Essai en cours…");
  try {
    say((await api.test(input())).message);
  } catch (error) {
    say(readable(error));
  }
});

$("forget").addEventListener("click", async () => {
  try {
    load(await api.save(input({ key: "", forgetKey: true })));
    say("Clé oubliée.");
  } catch (error) {
    say(readable(error));
  }
});

api.get().then(load, (e) => say(readable(e)));

function showUpdates(state) {
  $("updateCheck").checked = Boolean(state.enabled);
  $("updateNote").textContent = state.packaged
    ? "Au lancement, puis toutes les quatre heures. Rien ne s'installe sans toi. Sur macOS, tant que l'application n'est pas signée, un lien vers la page de la version est proposé à la place."
    : "Depuis le code source, aucune mise à jour n'est recherchée.";
}

$("updateCheck").addEventListener("change", async () => {
  try {
    showUpdates(await api.setUpdates($("updateCheck").checked));
  } catch (error) {
    say(readable(error));
  }
});

api.updates().then(showUpdates, () => {
  $("updateNote").textContent = "Le réglage des mises à jour est indisponible.";
});
