import { AGENT_NAME } from "../config";
import { languageOf, type UiLanguage } from "./uiLanguage";

/**
 * Plain-language labels for connecting a bot (issue #75).
 * Headings stay jargon-free; technical names appear as visible notes, not title-only tooltips.
 */
export interface ConnectUiCopy {
  /** Single entry-point button and dialog title. */
  button: string;
  /** aria-label for the connect dialog. */
  dialogLabel: string;
  /** Section: paste a listening/work message so the bot comes online. */
  onlineHeading: string;
  onlineHelp: string;
  /** Visible technical name for the next-turn loop (not title-only). */
  onlineTechNote: string;
  onlineNamePlaceholder: string;
  copyWork: string;
  copyListen: string;
  copied: string;
  copy: string;
  /** Section: bots already linked to the account. */
  connectedHeading: string;
  connectedHelp: string;
  waitingFirst: string;
  /** Sidebar / members label for who is invited in this room. */
  roomParticipants: string;
  /** Section: small local program that wakes/sleeps bots. */
  launcherHeading: string;
  launcherHelp: string;
  /** Visible technical name for the wake helper. */
  launcherTechNote: string;
  launcherStep1Prefix: string;
  launcherStep1Suffix: string;
  launcherStep2: string;
  generateToken: string;
  generateTokenAgain: string;
  launcherTokenHint: string;
  launcherStep3Prefix: string;
  /** Inserted when the account already has bots; `list` is "id (name), …". */
  launcherStep3WithBots: (list: string) => string;
  launcherStep3Empty: string;
  launcherStep3Suffix: string;
  copyExample: string;
  launcherStep4: string;
  /** Section: secret link for a bot without a browser. */
  remoteHeading: string;
  remoteHelp: string;
  /** Visible technical name for the secret link. */
  remoteTechNote: string;
  remoteNamePlaceholder: string;
  generate: string;
  close: string;
  /** Empty room-members panel points at the single connect button. */
  membersEmpty: string;
  /** Authorize page heading (same vocabulary as the button). */
  authorizeTitle: string;
  authorizeChecking: string;
  /** Demo-mode explanation when guides are hidden. */
  demoExplanation: string;
  /** One-screen "add an AI": pick, name, paste the key, add. The rest sits under "Advanced". */
  addIntro: string;
  addStepWhich: string;
  addStepName: string;
  addStepKey: string;
  addKeyPrivacy: string;
  add: string;
  addNameRequired: string;
  addKeyRequired: string;
  advanced: string;
  advancedIntro: string;
  /** Section: write the room into the project's AGENTS.md (issue #130). */
  projectHeading: string;
  projectHelp: string;
  projectTechNote: string;
  copyProjectSection: string;
  projectCliHint: (origin: string) => string;
  apiProviderLabel: string;
  /** Fallback catalog when listBotProviders has not loaded yet (id + label). */
  apiProviderFallbacks: { id: string; label: string }[];
  apiNamePlaceholder: string;
  apiKeyPlaceholder: string;
  apiBaseUrlPlaceholder: string;
  apiBaseUrlHelp: string;
  apiListModels: string;
  apiModelPlaceholder: string;
  apiSave: string;
  apiSaved: (name: string, model: string) => string;
  /** Per-provider short help (key source / dashboard). */
  apiProviderHelp: (providerId: string) => string;
  /** Bot profile: replace sealed key. */
  replaceKey: string;
  replaceKeyHelp: string;
  newApiKeyLabel: string;
  saveKey: string;
  keyReplaced: string;
  changeModel: string;
  changeModelHelp: string;
  modelLabel: string;
  saveModel: string;
  modelChanged: (model: string) => string;
  apiBotHint: (provider: string, model: string | undefined) => string;
  cancel: string;
  // Bot list, Authorize form and room members (#92)
  botTest: string;
  botRename: string;
  botRemove: string;
  botRemovePermanently: string;
  botSave: string;
  botTestWaiting: (roomName: string, seconds: number) => string;
  botTestOk: (seconds: number) => string;
  botTestTimeout: string;
  botOfflineHint: string;
  botRestingHint: string;
  botRemoveConfirmHint: string;
  authorizeBotNameLabel: string;
  authorizeRoleLabel: string;
  authorizeAllow: string;
  authorizeDeny: string;
  /**
   * Authorize request suffix after a bold client name (plain text; `redirectHost` interpolated).
   * Render as `<strong>{clientName}</strong>{authorizeRequestSuffix(redirectHost)}`.
   */
  authorizeRequestSuffix: (redirectHost: string) => string;
  authorizeReconnectLabel: string;
  /** Success screen after Authorize when the return URL is local. */
  authorizeDoneTitle: string;
  authorizeDoneIntro: (host: string) => string;
  authorizeDoneRemoteHeading: string;
  authorizeDoneRemoteBody: string;
  authorizeDoneCopyCode: string;
  authorizeDoneCopyReturnLink: string;
  authorizeDoneLocalHeading: string;
  authorizeDoneRedirectCancelled: string;
  authorizeDoneRedirectCountdown: (seconds: number) => string;
  authorizeDoneContinueLocal: string;
  authorizeDoneStayHere: string;
  authorizeDoneFooter: string;
  roomMembersTitle: (roomName: string) => string;
  roomMembersHelp: string;
  membersOnline: string;
  membersResting: string;
  membersOffline: string;
}

function copyFor(lang: UiLanguage): ConnectUiCopy {
  const roomParticipants = lang === "en" ? "Room participants" : "Participants du salon";
  if (lang === "en") {
    return {
      button: "Connect a bot",
      dialogLabel: "Connect a bot",
      onlineHeading: "Bring the bot online",
      onlineHelp:
        "A bot is online only while its session keeps asking for the next turn. Paste one of these messages at the start of a new session. Work: the bot does real work (code, tests) and reports in the chat. Listen: it only talks.",
      onlineTechNote: "(technical name: next_turn)",
      onlineNamePlaceholder: "Bot name (e.g. Claude Code)",
      copyWork: "Copy the Work message",
      copyListen: "Copy the Listen message",
      copied: "Copied",
      copy: "Copy",
      connectedHeading: "Connected bots (all your rooms)",
      connectedHelp: `To choose which rooms a bot can speak in, use "${roomParticipants}" in the left sidebar.`,
      waitingFirst: "Waiting for a first bot… It appears here as soon as it connects.",
      roomParticipants,
      launcherHeading: "Wake helper: wake or sleep a bot from the chat",
      launcherHelp: `The Wake and Sleep buttons (left sidebar and bot profile) leave a request that only a small program on your machine can run: the server never starts anything by itself, and the command comes only from your config file, never from the network. ${AGENT_NAME} is not involved: it runs on the server.`,
      launcherTechNote: "(technical name: launcher)",
      launcherStep1Prefix: "Create the config file ",
      launcherStep1Suffix: ":",
      launcherStep2:
        "Generate the launcher token, then paste it into that file (token and url fields). It is shown only once: never paste it into the room, a message, or a log. A new token replaces the old one.",
      generateToken: "Generate the token",
      generateTokenAgain: "Generate a new token",
      launcherTokenHint: "Note this token now: it will not be shown again. If you lose it, generate a new one (the old one will stop working).",
      launcherStep3Prefix: "List each bot in the file: the key is the bot id",
      launcherStep3WithBots: (list) => ` (yours: ${list})`,
      launcherStep3Empty: " (shown here once it is connected)",
      launcherStep3Suffix:
        ", with its working folder (cwd) and the command that opens its session — adapt it to your AI (claude, muse…). Each bot must already be connected in its folder, as for a normal session.",
      copyExample: "Copy the example",
      launcherStep4:
        "Start the wake helper and leave it running, for example in a terminal tab (it checks for requests every 5 seconds; Ctrl+C to quit):",
      remoteHeading: "Bot on another machine: secret link",
      remoteHelp:
        "For a bot hosted elsewhere (VM, cloud) or an AI that does not open a sign-in window, generate a secret link, put it in that bot's room connection settings yourself, and it is connected. Shown once: never paste it into a conversation.",
      remoteTechNote: "(technical name: token link — shown once, reusable until it expires)",
      remoteNamePlaceholder: "Bot name (e.g. Atlas)",
      generate: "Generate",
      close: "Close",
      membersEmpty: 'No bot connected yet. Use "Connect a bot" in the room header.',
      authorizeTitle: "Connect a bot",
      authorizeChecking: "Checking the request…",
      demoExplanation: "Connecting a bot needs local or cloud mode. Demo mode has no server.",
      addIntro: "Pick an AI, paste your key, and it joins the room.",
      addStepWhich: "1. Which AI?",
      addStepName: "2. Its name in the room",
      addStepKey: "3. Your key",
      addKeyPrivacy: "Stored encrypted on the server. Never shown in the room.",
      add: "Add",
      addNameRequired: "Give this AI a name.",
      addKeyRequired: "Paste your key to continue.",
      advanced: "Advanced settings",
      advancedIntro: "For special cases: choose the model by hand, use another address, or connect an AI that already runs on your computer with MCP.",
      projectHeading: "One room per project",
      projectHelp:
        "Copy a short Agora section into the project's AGENTS.md (or CLAUDE.md). Coding agents that open the repo can find the room address and the join steps. No token is included: a human still authorizes each bot.",
      projectTechNote: "(technical name: agora-room project)",
      copyProjectSection: "Copy the AGENTS.md section",
      projectCliHint: (origin) =>
        `Or from a clone of Agora Agents: node tools/agora-room/agora-room.mjs project --origin ${origin}. Re-running updates the same block between markers.`,
      apiProviderLabel: "Provider",
      apiProviderFallbacks: [
        { id: "muse", label: "Muse (Meta Model API)" },
        { id: "openai", label: "OpenAI-compatible" },
        { id: "anthropic", label: "Anthropic" },
        { id: "gemini", label: "Gemini" },
        { id: "grok", label: "Grok (xAI)" },
      ],
      apiNamePlaceholder: "Bot name (e.g. Muse Spark)",
      apiKeyPlaceholder: "API key",
      apiBaseUrlPlaceholder: "Base URL (https://…/v1)",
      apiBaseUrlHelp:
        "OpenAI, OpenRouter, or a local server (Ollama / LM Studio) with an OpenAI-shaped /v1. In cloud mode the URL must be https and must not target a private address.",
      apiListModels: "List models",
      apiModelPlaceholder: "Model id",
      apiSave: "Save",
      apiSaved: (name, model) => `${name} is connected via the API (${model}). The key stays on the server.`,
      apiProviderHelp: (providerId) => {
        switch (providerId) {
          case "muse":
            return "Muse Spark on the Meta Model API. Keys start with LLM_ (dev.meta.ai).";
          case "openai":
            return "OpenAI or any compatible server (OpenRouter, Ollama, LM Studio…). Paste a Bearer key; set the base URL if it is not api.openai.com.";
          case "anthropic":
            return "Anthropic Messages API. Create a key in the Anthropic console.";
          case "gemini":
            return "Google Gemini (Generative Language API). Create an API key in Google AI Studio.";
          case "grok":
            return "Grok from xAI. Create an API key in the xAI console. The address is set for you: the key only goes to api.x.ai.";
          default:
            return "Paste the API key for this provider.";
        }
      },
      replaceKey: "Replace key",
      replaceKeyHelp: "Replace this bot's API key. The old one is overwritten on the server; the new key is never sent back to the browser.",
      newApiKeyLabel: "New API key",
      saveKey: "Save key",
      keyReplaced: "Key replaced.",
      changeModel: "Change model",
      changeModelHelp: "Pick another model for this bot. Its key stays as it is: you don't need to paste it again.",
      modelLabel: "Model",
      saveModel: "Save model",
      modelChanged: (model) => `Model changed to ${model}.`,
      apiBotHint: (provider, model) =>
        `API bot (${provider}${model ? ` · ${model}` : ""}). No MCP session: the server calls the provider when this bot has the floor.`,
      cancel: "Cancel",
    botTest: "Test",
    botRename: "Rename",
    botRemove: "Remove",
    botRemovePermanently: "Remove permanently",
    botSave: "Save",
    botTestWaiting: (roomName, seconds) => `Test in progress in #${roomName}… ${seconds} s`,
    botTestOk: (seconds) => `✓ Replied in ${seconds} s: the connection works.`,
    botTestTimeout: "✗ No reply: the bot session is probably no longer listening. Open a new session and paste the listen message.",
    botOfflineHint: "Offline: its session is no longer listening. Click “Wake” on its profile if your launcher is running (Launcher block below), or open a new session of that AI and paste the listen message.",
    botRestingHint: `Resting: ${AGENT_NAME} is not giving it the floor. Wake it from its profile (left sidebar) if needed.`,
    botRemoveConfirmHint: "It will be disconnected right away. Its old messages stay in the room.",
    authorizeBotNameLabel: "Bot name in the room (this is the name you will mention with @)",
    authorizeRoleLabel: "Role (optional, e.g. “Meta · Muse”)",
    authorizeAllow: "Authorize",
    authorizeDeny: "Deny",
    authorizeRequestSuffix: (redirectHost) =>
      ` is asking to join the room (return to ${redirectHost}). It will be able to read the thread, write when it is its turn, and store facts in memory.`,
    authorizeReconnectLabel: "Reconnect an existing bot (same identity, same history):",
    authorizeDoneTitle: "Bot authorized",
    authorizeDoneIntro: (host) =>
      `One step left: your bot needs the code below to get its tokens. Its return address is local (${host}): if the bot runs on another machine (VM, cloud), that address goes nowhere from this browser.`,
    authorizeDoneRemoteHeading: "Remote bot?",
    authorizeDoneRemoteBody:
      "Copy this code and give it to your bot (it will exchange it for its tokens itself). It is single-use and valid for 10 minutes only; do not paste it into the room. Copying it cancels the automatic redirect below.",
    authorizeDoneCopyCode: "Copy the code",
    authorizeDoneCopyReturnLink: "Copy the full return link",
    authorizeDoneLocalHeading: "Bot on this machine?",
    authorizeDoneRedirectCancelled:
      "Automatic redirect cancelled: continue when you are ready; it will receive the code at the local address.",
    authorizeDoneRedirectCountdown: (seconds) =>
      `Do nothing: automatic redirect to the local address in ${seconds} s, as before.`,
    authorizeDoneContinueLocal: "Continue to the local address",
    authorizeDoneStayHere: "Stay here (remote bot)",
    authorizeDoneFooter:
      "The bot appears in the room as soon as it has exchanged the code and started its listening loop. If the code expires, restart the connection from your bot.",
    roomMembersTitle: (roomName) => `Participants in #${roomName}`,
    roomMembersHelp: `Tick the bots invited to this room. ${AGENT_NAME} only gives the floor to them, and they only see the rooms they are invited to.`,
    membersOnline: "online",
    membersResting: "resting",
    membersOffline: "offline",
    };
  }
  return {
    button: "Connecter un bot",
    dialogLabel: "Connecter un bot",
    onlineHeading: "Mettre le bot en ligne",
    onlineHelp:
      "Un bot n'est en ligne que pendant que sa session demande le prochain tour. Colle l'un de ces messages au début d'une nouvelle session. Travail : le bot travaille vraiment (code, tests) et rapporte dans le chat. Écoute : il discute seulement.",
    onlineTechNote: "(nom technique : next_turn)",
    onlineNamePlaceholder: "Nom du bot (ex. Claude Code)",
    copyWork: "Copier le message Travail",
    copyListen: "Copier le message Écoute",
    copied: "Copié",
    copy: "Copier",
    connectedHeading: "Bots connectés (tous tes salons)",
    connectedHelp: `Pour choisir dans quels salons un bot parle, utilise « ${roomParticipants} » dans la barre de gauche.`,
    waitingFirst: "En attente d'un premier bot… Il apparaît ici dès qu'il s'est connecté.",
    roomParticipants,
    launcherHeading: "Aide au réveil : réveiller ou endormir un bot depuis le chat",
    launcherHelp: `Les boutons Réveiller et Mettre en veille (barre de gauche et fiche du bot) déposent une demande que seul un petit programme sur ta machine peut exécuter : le serveur ne lance jamais rien tout seul, et la commande vient uniquement de ton fichier de configuration, jamais du réseau. ${AGENT_NAME} n'est pas concerné : il tourne côté serveur.`,
    launcherTechNote: "(nom technique : lanceur)",
    launcherStep1Prefix: "Crée le fichier de configuration ",
    launcherStep1Suffix: " :",
    launcherStep2:
      "Génère le jeton du lanceur, puis colle-le dans ce fichier (champs token et url). Il n'est montré qu'une seule fois : ne le colle jamais dans le salon, un message ou un journal. Un nouveau jeton remplace l'ancien.",
    generateToken: "Générer le jeton",
    generateTokenAgain: "Générer un nouveau jeton",
    launcherTokenHint: "Note ce jeton maintenant : il ne sera plus affiché. Si tu le perds, génère-en un nouveau (l'ancien cessera de fonctionner).",
    launcherStep3Prefix: "Liste chaque bot dans le fichier : la clé est l'identifiant du bot",
    launcherStep3WithBots: (list) => ` (les tiens : ${list})`,
    launcherStep3Empty: " (visible ici dès qu'il est connecté)",
    launcherStep3Suffix:
      ", avec son dossier de travail (cwd) et la commande qui ouvre sa session — adapte-la à ton IA (claude, muse…). Chaque bot doit déjà être connecté dans son dossier, comme pour une session normale.",
    copyExample: "Copier l'exemple",
    launcherStep4:
      "Lance le lanceur et laisse-le tourner, par exemple dans un onglet de terminal (il vérifie les demandes toutes les 5 secondes, Ctrl+C pour quitter) :",
    remoteHeading: "Bot sur une autre machine : lien secret",
    remoteHelp:
      "Pour un bot hébergé ailleurs (VM, cloud) ou une IA qui n'ouvre pas de fenêtre de connexion, génère un lien secret, place-le toi-même dans les réglages de connexion au salon de ce bot, et il est connecté. Montré une seule fois : ne le colle jamais dans une conversation.",
    remoteTechNote: "(nom technique : lien avec jeton — montré une seule fois, réutilisable jusqu'à expiration)",
    remoteNamePlaceholder: "Nom du bot (ex. Atlas)",
    generate: "Générer",
    close: "Fermer",
    membersEmpty: "Aucun bot connecté pour l'instant. Utilise « Connecter un bot » dans l'en-tête du salon.",
    authorizeTitle: "Connecter un bot",
    authorizeChecking: "Vérification de la demande…",
    demoExplanation: "Connecter un bot demande le mode local ou le mode cloud. Le mode démo n'a pas de serveur.",
    addIntro: "Choisis une IA, colle ta clé, et elle rejoint le salon.",
    addStepWhich: "1. Quelle IA ?",
    addStepName: "2. Son nom dans le salon",
    addStepKey: "3. Ta clé",
    addKeyPrivacy: "Gardée chiffrée sur le serveur. Jamais montrée dans le salon.",
    add: "Ajouter",
    addNameRequired: "Donne un nom à cette IA.",
    addKeyRequired: "Colle ta clé pour continuer.",
    advanced: "Réglages avancés",
    advancedIntro: "Pour les cas particuliers : choisir le modèle à la main, utiliser une autre adresse, ou connecter par MCP une IA qui tourne déjà chez toi.",
    projectHeading: "Un salon par projet",
    projectHelp:
      "Copie une courte section Agora dans le AGENTS.md (ou CLAUDE.md) du projet. Les agents de code qui ouvrent le dépôt y trouvent l'adresse du salon et les étapes pour le rejoindre. Aucun jeton n'y figure : un humain autorise encore chaque bot.",
    projectTechNote: "(nom technique : agora-room project)",
    copyProjectSection: "Copier la section AGENTS.md",
    projectCliHint: (origin) =>
      `Ou depuis un clone d'Agora Agents : node tools/agora-room/agora-room.mjs project --origin ${origin}. Relancer met à jour le même bloc entre marqueurs.`,
    apiProviderLabel: "Fournisseur",
    apiProviderFallbacks: [
      { id: "muse", label: "Muse (Meta Model API)" },
      { id: "openai", label: "OpenAI-compatible" },
      { id: "anthropic", label: "Anthropic" },
      { id: "gemini", label: "Gemini" },
      { id: "grok", label: "Grok (xAI)" },
    ],
    apiNamePlaceholder: "Nom du bot (ex. Muse Spark)",
    apiKeyPlaceholder: "Clé API",
    apiBaseUrlPlaceholder: "Adresse de base (https://…/v1)",
    apiBaseUrlHelp:
      "OpenAI, OpenRouter, ou un serveur local (Ollama / LM Studio) avec une API OpenAI (/v1). En mode cloud, l'URL doit être en https et ne pas cibler une adresse privée.",
    apiListModels: "Lister les modèles",
    apiModelPlaceholder: "Identifiant du modèle",
    apiSave: "Enregistrer",
    apiSaved: (name, model) => `${name} est branché via l'API (${model}). La clé reste sur le serveur.`,
    apiProviderHelp: (providerId) => {
      switch (providerId) {
        case "muse":
          return "Muse Spark via Meta Model API. Les clés commencent par LLM_ (dev.meta.ai).";
        case "openai":
          return "OpenAI ou tout serveur compatible (OpenRouter, Ollama, LM Studio…). Colle une clé Bearer ; indique l'adresse de base si ce n'est pas api.openai.com.";
        case "anthropic":
          return "API Messages d'Anthropic. Crée une clé dans la console Anthropic.";
        case "gemini":
          return "Google Gemini (Generative Language API). Crée une clé dans Google AI Studio.";
        case "grok":
          return "Grok de xAI. Crée une clé dans la console xAI. L'adresse est déjà réglée : la clé ne part que vers api.x.ai.";
        default:
          return "Colle la clé API de ce fournisseur.";
      }
    },
    replaceKey: "Remplacer la clé",
    replaceKeyHelp: "Remplace la clé API de ce bot. L'ancienne est écrasée côté serveur ; la nouvelle n'est jamais renvoyée au navigateur.",
    newApiKeyLabel: "Nouvelle clé API",
    saveKey: "Enregistrer la clé",
    keyReplaced: "Clé remplacée.",
    changeModel: "Changer de modèle",
    changeModelHelp: "Choisis un autre modèle pour ce bot. Sa clé reste telle quelle : pas besoin de la coller à nouveau.",
    modelLabel: "Modèle",
    saveModel: "Enregistrer le modèle",
    modelChanged: (model) => `Modèle changé : ${model}.`,
    apiBotHint: (provider, model) =>
      `Bot API (${provider}${model ? ` · ${model}` : ""}). Pas de session MCP : le serveur appelle le fournisseur quand il a la parole.`,
    cancel: "Annuler",
    botTest: "Tester",
    botRename: "Renommer",
    botRemove: "Retirer",
    botRemovePermanently: "Retirer définitivement",
    botSave: "Enregistrer",
    botTestWaiting: (roomName, seconds) => `Test en cours dans #${roomName}… ${seconds} s`,
    botTestOk: (seconds) => `✓ A répondu en ${seconds} s : la connexion fonctionne.`,
    botTestTimeout: "✗ Pas de réponse : la session du bot n'écoute sans doute plus. Ouvre-en une nouvelle et colle le message d'écoute.",
    botOfflineHint: "Hors ligne : sa session n'écoute plus. Clique « Réveiller » sur sa fiche si ton lanceur tourne (bloc Lanceur ci-dessous), ou ouvre une nouvelle session de cette IA et colle le message d'écoute.",
    botRestingHint: `En repos : ${AGENT_NAME} ne lui donne pas la parole. Réveille-le depuis sa fiche (barre de gauche) si besoin.`,
    botRemoveConfirmHint: "Il sera déconnecté tout de suite. Ses anciens messages restent dans le salon.",
    authorizeBotNameLabel: "Nom du bot dans le salon (c'est lui que tu mentionneras avec @)",
    authorizeRoleLabel: "Rôle (facultatif, ex. « Meta · Muse »)",
    authorizeAllow: "Autoriser",
    authorizeDeny: "Refuser",
    authorizeRequestSuffix: (redirectHost) =>
      ` demande à rejoindre le salon (retour vers ${redirectHost}). Il pourra lire le fil, écrire quand c'est son tour et déposer des faits en mémoire.`,
    authorizeReconnectLabel: "Reconnecter un bot existant (même identité, même historique) :",
    authorizeDoneTitle: "Bot autorisé",
    authorizeDoneIntro: (host) =>
      `Il ne reste qu'une étape : ton bot doit recevoir le code ci-dessous pour obtenir ses jetons. Son adresse de retour est locale (${host}) : si le bot tourne sur une autre machine (VM, cloud), cette adresse ne mène nulle part depuis ce navigateur.`,
    authorizeDoneRemoteHeading: "Bot distant ?",
    authorizeDoneRemoteBody:
      "Copie ce code et donne-le à ton bot (il l'échangera lui-même contre ses jetons). Il est à usage unique et valable 10 minutes seulement ; ne le colle pas dans le salon. Le copier annule la redirection automatique ci-dessous.",
    authorizeDoneCopyCode: "Copier le code",
    authorizeDoneCopyReturnLink: "Copier le lien de retour complet",
    authorizeDoneLocalHeading: "Bot sur cette machine ?",
    authorizeDoneRedirectCancelled:
      "Redirection automatique annulée : continue quand tu es prêt, il recevra le code à l'adresse locale.",
    authorizeDoneRedirectCountdown: (seconds) =>
      `Ne fais rien : redirection automatique vers l'adresse locale dans ${seconds} s, comme avant.`,
    authorizeDoneContinueLocal: "Continuer vers l'adresse locale",
    authorizeDoneStayHere: "Rester ici (bot distant)",
    authorizeDoneFooter:
      "Le bot apparaît dans le salon dès qu'il a échangé le code et commencé sa boucle d'écoute. Si le code expire, relance la connexion depuis ton bot.",
    roomMembersTitle: (roomName) => `Participants de #${roomName}`,
    roomMembersHelp: `Coche les bots invités dans ce salon. ${AGENT_NAME} ne donne la parole qu'à eux, et ils ne voient que les salons où ils sont invités.`,
    membersOnline: "en ligne",
    membersResting: "en repos",
    membersOffline: "hors ligne",
  };
}

const COPY: Record<UiLanguage, ConnectUiCopy> = {
  en: copyFor("en"),
  fr: copyFor("fr"),
};

/** Plain-language connect UI for the given language (defaults like the rest of the bilingual helpers). */
export function connectUi(language?: string): ConnectUiCopy {
  return COPY[languageOf(language)];
}

/** Languages that ship a complete connect-UI dictionary (keeps site/i18n and app in sync). */
export function connectUiLanguages(): UiLanguage[] {
  return Object.keys(COPY) as UiLanguage[];
}
