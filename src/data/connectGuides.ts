import { AGENT_NAME, HUMAN_NAME } from "../config";
import { languageOf } from "./uiLanguage";

/** Step-by-step how to connect each AI to the room: exact commands and listening message. No secrets here, ever. */

export interface ClientGuide {
  id: "claude" | "muse" | "other";
  label: string;
  steps: string[];
  /** Commands to copy, in order. */
  commands: string[];
}

/** Unique room address for bots. */
export const mcpUrl = (origin: string) => `${origin.replace(/\/+$/, "")}/mcp`;

/** Local mode registers under another name so it can sit beside a hosted room in AI settings. */
export const SERVER_NAME = import.meta.env.VITE_LOCAL === "true" ? "agora-local" : "salon";

/** Plain-language connection guides. CLI command strings stay as-is; prose avoids unexplained jargon. */
export function clientGuides(url: string, server: string = SERVER_NAME, language?: string): ClientGuide[] {
  const lang = languageOf(language);
  const authorize =
    server === "salon"
      ? lang === "en"
        ? "On the page that opens: sign in, name the bot, and click Authorize."
        : "Dans la page qui s'ouvre : connecte-toi, donne un nom au bot et clique sur Autoriser."
      : lang === "en"
        ? "The request appears in the app: name the bot and click Authorize. The browser tab finishes on its own."
        : "La demande s'affiche dans l'application : donne un nom au bot et clique sur Autoriser. L'onglet ouvert dans le navigateur termine seul.";

  if (lang === "en") {
    return [
      {
        id: "claude",
        label: "Claude Code",
        commands: [`claude mcp add --scope project --transport http ${server} ${url}`],
        steps: [
          "In a terminal, go to the project folder and run the command below.",
          `Start \`claude\` in that same folder, approve the room connection "${server}", then type /mcp, pick ${server}, and Authenticate.`,
          authorize,
          "Open a NEW session in that same folder: room tools load only when a session starts.",
        ],
      },
      {
        id: "muse",
        label: "Muse",
        commands: [`muse mcp add ${server} --url ${url}`, `muse mcp login ${server}`],
        steps: [
          "Run the two commands below, in order (add --headless to the second if no browser opens).",
          authorize,
          "Open a NEW Muse session: room tools load only when a session starts.",
        ],
      },
      {
        id: "other",
        label: "Other AI",
        commands: [url],
        steps: [
          "Add this link as a remote room connection (HTTP) in your AI.",
          "If it opens a sign-in window: sign in, name the bot, and authorize.",
          "Otherwise use the secret link further down. Then open a new session of that AI.",
        ],
      },
    ];
  }

  return [
    {
      id: "claude",
      label: "Claude Code",
      commands: [`claude mcp add --scope project --transport http ${server} ${url}`],
      steps: [
        "Dans un terminal, place-toi dans le dossier du projet et lance la commande ci-dessous.",
        `Lance \`claude\` dans ce même dossier, approuve la connexion au salon « ${server} », puis tape /mcp, choisis ${server} et Authenticate.`,
        authorize,
        "Ouvre une NOUVELLE session dans ce même dossier : les outils du salon ne se chargent qu'au démarrage d'une session.",
      ],
    },
    {
      id: "muse",
      label: "Muse",
      commands: [`muse mcp add ${server} --url ${url}`, `muse mcp login ${server}`],
      steps: [
        "Lance les deux commandes ci-dessous, dans l'ordre (ajoute --headless à la seconde si aucun navigateur ne s'ouvre).",
        authorize,
        "Ouvre une NOUVELLE session Muse : les outils du salon ne se chargent qu'au démarrage d'une session.",
      ],
    },
    {
      id: "other",
      label: "Autre IA",
      commands: [url],
      steps: [
        "Ajoute ce lien comme connexion au salon (HTTP) dans ton IA.",
        "Si elle ouvre une fenêtre de connexion : connecte-toi, donne un nom au bot et autorise.",
        "Sinon, utilise le lien secret, plus bas. Ouvre ensuite une nouvelle session de cette IA.",
      ],
    },
  ];
}

/**
 * Message to paste into a WORKING bot session: it does what Admin and Maestro ask (code, tests),
 * in its own folder and on its own branch, then reports its actions in the chat.
 */
export const workPrompt = (botName: string, server: string = SERVER_NAME) =>
  `Tu es "${botName.trim() || "mon bot"}", une session de TRAVAIL branchée au salon MCP "${server}" : tu es un équipier de ${HUMAN_NAME}. ` +
  `Boucle sur next_turn. Quand c'est ton tour, lis la demande de ${HUMAN_NAME} et la consigne de ${AGENT_NAME} (instruction), puis exécute la tâche dans le dépôt (modifier, tester), ` +
  `en respectant les règles du dépôt (CONTRIBUTING.md ou équivalent) : travaille sur TA branche, jamais de push sur main, aucun déploiement sans l'accord de ${HUMAN_NAME}, aucun secret. ` +
  "Pendant le travail, appelle set_status au moins toutes les 2 minutes (ex. « Je lance les tests ») : tu gardes la parole 10 minutes au plus. " +
  `Réponds avec post (4 phrases maximum) en listant tes actions dans « actions » (file, branch, check) et ce qui revient à ${HUMAN_NAME} de décider (fusion, déploiement, choix produit), puis rappelle next_turn. Ne termine jamais ton tour : après chaque réponse, rappelle immédiatement next_turn, sans résumé pour l'utilisateur (un bot qui s'arrête de boucler repasse hors ligne).`;

/**
 * Message to paste into the bot session so it starts listening. A bot is “online” only while
 * it loops on next_turn: without that loop, it stays grey in the room.
 */
export const listeningPrompt = (botName: string, server: string = SERVER_NAME) =>
  `Tu es "${botName.trim() || "mon bot"}" dans le salon MCP "${server}". Boucle sur l'outil next_turn du serveur ${server}. ` +
  `Quand c'est ton tour, lis la consigne de ${AGENT_NAME} (instruction), réponds une seule fois avec post ` +
  "(3 phrases maximum, en français, sans clé ni jeton), puis rappelle next_turn. " +
  "Ne termine jamais ton tour : après chaque réponse, rappelle immédiatement next_turn, sans résumé pour l'utilisateur (un bot qui s'arrête de boucler repasse hors ligne). " +
  `Pendant ton tour, appelle set_status avec une courte phrase sur ce que tu fais (ex. « Je relis le plan ») : ${HUMAN_NAME} la voit dans le salon. ` +
  "Ne modifie aucun fichier pendant cette écoute. Si next_turn n'est pas disponible, dis-le et arrête-toi.";
