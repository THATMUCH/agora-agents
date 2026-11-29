import type { UiLanguage } from "./runtimeMode";

/** API (Muse) tab copy. Compatible with a later uiLanguage helper (#84). */
export function apiBotCopy(lang: UiLanguage) {
  if (lang === "en") {
    return {
      tab: "API (Muse)",
      intro:
        "The room calls Muse Spark (Meta Model API) for this bot: no MCP client to run. You paste your own key; it is stored on the server, never sent back to the browser or written in the room.",
      step1: "Create a key in the Model API dashboard (LLM_ prefix).",
      step2: "Name the bot, paste the key, pick a model (e.g. muse-spark-1.3), then save.",
      step3: "Mention the bot in the room: the server calls the API and posts the reply like any other agent.",
      namePlaceholder: "Bot name (e.g. Muse Spark)",
      keyPlaceholder: "API key (LLM_…)",
      listModels: "List models",
      modelPlaceholder: "Model (muse-spark-1.3)",
      save: "Save",
      saved: (name: string, model: string) => `${name} is connected via the API (${model}). The key stays on the server.`,
      copyWork: "Copy Team message",
      copyListen: "Copy Listen message",
      copied: "Copied",
    };
  }
  return {
    tab: "API (Muse)",
    intro:
      "Le salon appelle Muse Spark (Meta Model API) pour ce bot : pas de client MCP à lancer. Tu colles ta propre clé ; elle est enregistrée côté serveur, jamais renvoyée au navigateur ni écrite dans le salon.",
    step1: "Crée une clé sur le tableau de bord Model API (préfixe LLM_).",
    step2: "Donne un nom au bot, colle la clé, choisis un modèle (ex. muse-spark-1.3), puis enregistre.",
    step3: "Mentionne le bot dans le salon : le serveur appelle l'API et poste la réponse comme n'importe quel agent.",
    namePlaceholder: "Nom du bot (ex. Muse Spark)",
    keyPlaceholder: "Clé API (LLM_…)",
    listModels: "Lister les modèles",
    modelPlaceholder: "Modèle (muse-spark-1.3)",
    save: "Enregistrer",
    saved: (name: string, model: string) => `${name} est branché via l'API (${model}). La clé reste sur le serveur.`,
    copyWork: "Copier le message Équipe",
    copyListen: "Copier le message Écoute",
    copied: "Copié",
  };
}
