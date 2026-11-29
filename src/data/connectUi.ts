import { languageOf, type UiLanguage } from "./uiLanguage";

/**
 * Plain-language labels for connecting a bot (issue #75).
 * Technical terms stay in `title` tooltips or in docs, not in the main button/heading copy.
 */
export interface ConnectUiCopy {
  /** Single entry-point button and dialog title. */
  button: string;
  /** aria-label for the connect dialog. */
  dialogLabel: string;
  /** Section: paste a listening/work message so the bot comes online. */
  onlineHeading: string;
  onlineHelp: string;
  onlineNamePlaceholder: string;
  copyWork: string;
  copyListen: string;
  copied: string;
  copy: string;
  /** Section: bots already linked to the account. */
  connectedHeading: string;
  connectedHelp: string;
  waitingFirst: string;
  /** Section: small local program that wakes/sleeps bots. */
  launcherHeading: string;
  launcherHelp: string;
  launcherTooltip: string;
  /** Section: secret link for a bot without a browser. */
  remoteHeading: string;
  remoteHelp: string;
  remoteTooltip: string;
  remoteNamePlaceholder: string;
  generate: string;
  close: string;
  /** Empty room-members panel points at the single connect button. */
  membersEmpty: string;
  /** Authorize page heading (same vocabulary as the button). */
  authorizeTitle: string;
  /** Demo-mode explanation when guides are hidden. */
  demoExplanation: string;
}

const COPY: Record<UiLanguage, ConnectUiCopy> = {
  en: {
    button: "Connect a bot",
    dialogLabel: "Connect a bot",
    onlineHeading: "Bring the bot online",
    onlineHelp:
      "A bot is online only while its session keeps asking for the next turn. Paste one of these messages at the start of a new session. Work: the bot does real work (code, tests) and reports in the chat. Listen: it only talks.",
    onlineNamePlaceholder: "Bot name (e.g. Claude Code)",
    copyWork: "Copy the Work message",
    copyListen: "Copy the Listen message",
    copied: "Copied",
    copy: "Copy",
    connectedHeading: "Connected bots (all your rooms)",
    connectedHelp: 'To choose which rooms a bot can speak in, use "Room participants" in the left sidebar.',
    waitingFirst: "Waiting for a first bot… It appears here as soon as it connects.",
    launcherHeading: "Wake helper: wake or sleep a bot from the chat",
    launcherHelp:
      "The Wake and Sleep buttons (left sidebar and bot profile) leave a request that only a small program on your machine can run: the server never starts anything by itself, and the command comes only from your config file, never from the network. The orchestrator is not involved: it runs on the server.",
    launcherTooltip: "Launcher — a small local program that runs wake and sleep requests",
    remoteHeading: "Bot on another machine: secret link",
    remoteHelp:
      "For a bot hosted elsewhere (VM, cloud) or an AI that does not open a sign-in window, generate a secret link, put it in that bot's room connection settings yourself, and it is connected. Shown once: never paste it into a conversation.",
    remoteTooltip: "Token link — a one-time secret URL that authorizes the bot without a browser",
    remoteNamePlaceholder: "Bot name (e.g. Atlas)",
    generate: "Generate",
    close: "Close",
    membersEmpty: 'No bot connected yet. Use "Connect a bot" in the room header.',
    authorizeTitle: "Connect a bot",
    demoExplanation: "Connecting a bot needs local or cloud mode. Demo mode has no server.",
  },
  fr: {
    button: "Connecter un bot",
    dialogLabel: "Connecter un bot",
    onlineHeading: "Mettre le bot en ligne",
    onlineHelp:
      "Un bot n'est en ligne que pendant que sa session demande le prochain tour. Colle l'un de ces messages au début d'une nouvelle session. Travail : le bot travaille vraiment (code, tests) et rapporte dans le chat. Écoute : il discute seulement.",
    onlineNamePlaceholder: "Nom du bot (ex. Claude Code)",
    copyWork: "Copier le message Travail",
    copyListen: "Copier le message Écoute",
    copied: "Copié",
    copy: "Copier",
    connectedHeading: "Bots connectés (tous tes salons)",
    connectedHelp: "Pour choisir dans quels salons un bot parle, utilise « Participants du salon » dans la barre de gauche.",
    waitingFirst: "En attente d'un premier bot… Il apparaît ici dès qu'il s'est connecté.",
    launcherHeading: "Aide au réveil : réveiller ou endormir un bot depuis le chat",
    launcherHelp:
      "Les boutons Réveiller et Mettre en veille (barre de gauche et fiche du bot) déposent une demande que seul un petit programme sur ta machine peut exécuter : le serveur ne lance jamais rien tout seul, et la commande vient uniquement de ton fichier de configuration, jamais du réseau. L'orchestrateur n'est pas concerné : il tourne côté serveur.",
    launcherTooltip: "Lanceur — petit programme local qui exécute les demandes de réveil et de veille",
    remoteHeading: "Bot sur une autre machine : lien secret",
    remoteHelp:
      "Pour un bot hébergé ailleurs (VM, cloud) ou une IA qui n'ouvre pas de fenêtre de connexion, génère un lien secret, place-le toi-même dans les réglages de connexion au salon de ce bot, et il est connecté. Montré une seule fois : ne le colle jamais dans une conversation.",
    remoteTooltip: "Lien avec jeton — URL secrète à usage unique qui autorise le bot sans navigateur",
    remoteNamePlaceholder: "Nom du bot (ex. Atlas)",
    generate: "Générer",
    close: "Fermer",
    membersEmpty: "Aucun bot connecté pour l'instant. Utilise « Connecter un bot » dans l'en-tête du salon.",
    authorizeTitle: "Connecter un bot",
    demoExplanation: "Connecter un bot demande le mode local ou le mode cloud. Le mode démo n'a pas de serveur.",
  },
};

/** Plain-language connect UI for the given language (defaults like the rest of the bilingual helpers). */
export function connectUi(language?: string): ConnectUiCopy {
  return COPY[languageOf(language)];
}

/** Languages that ship a complete connect-UI dictionary (keeps site/i18n and app in sync). */
export function connectUiLanguages(): UiLanguage[] {
  return Object.keys(COPY) as UiLanguage[];
}
