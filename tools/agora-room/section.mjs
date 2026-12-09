/**
 * Shared Agora project-section helpers for AGENTS.md / CLAUDE.md.
 * Used by the CLI (`agora-room.mjs`) and re-exported into the web UI.
 * Never accepts or emits tokens, keys, or personal secret links.
 */

export const AGORA_SECTION_START = "<!-- agora-room:start -->";
export const AGORA_SECTION_END = "<!-- agora-room:end -->";

const MAX_ROOM_NAME = 60;
const MAX_DESCRIPTION = 120;
const MAX_PROJECT = 120;

/** @param {string} origin */
export function mcpUrl(origin) {
  return `${String(origin || "").replace(/\/+$/, "")}/mcp`;
}

/** @param {"local" | "cloud"} mode */
export function serverNameForMode(mode) {
  return mode === "local" ? "agora-local" : "salon";
}

/**
 * @param {unknown} value
 * @param {number} max
 */
function oneLine(value, max) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/**
 * @param {string | undefined} language
 * @returns {"en" | "fr"}
 */
function languageOf(language) {
  if (language === "en" || language === "fr") return language;
  return "en";
}

/**
 * @typedef {object} AgoraProjectSectionInput
 * @property {string} roomName
 * @property {string} origin
 * @property {"local" | "cloud"} mode
 * @property {string} [description]
 * @property {string} [project]
 * @property {string} [language]
 * @property {string} [serverName]
 */

/**
 * Plain markdown body for the Agora block (without markers).
 * @param {AgoraProjectSectionInput} input
 */
export function formatAgoraProjectSection(input) {
  const lang = languageOf(input.language);
  const roomName = oneLine(input.roomName, MAX_ROOM_NAME) || (lang === "en" ? "room" : "salon");
  const description = oneLine(input.description, MAX_DESCRIPTION);
  const project = oneLine(input.project, MAX_PROJECT);
  const mode = input.mode === "local" ? "local" : "cloud";
  const server = oneLine(input.serverName, 40) || serverNameForMode(mode);
  const url = mcpUrl(input.origin);
  const claudeCmd = `claude mcp add --scope project --transport http ${server} ${url}`;
  const museCmd = `muse mcp add ${server} --url ${url}`;

  const ctx = { roomName, project, description, mode, server, url, claudeCmd, museCmd };
  return lang === "fr" ? formatFrench(ctx) : formatEnglish(ctx);
}

/**
 * @param {{ roomName: string, project: string, description: string, mode: "local" | "cloud", server: string, url: string, claudeCmd: string, museCmd: string }} ctx
 */
function formatEnglish(ctx) {
  const lines = [
    `## Agora room`,
    ``,
    `This repository has an Agora Agents room: **${ctx.roomName}**.`,
  ];
  if (ctx.project || ctx.description) {
    lines.push(``);
    if (ctx.project) lines.push(`- Project: \`${ctx.project}\``);
    if (ctx.description) lines.push(`- Purpose: ${ctx.description}`);
  }
  lines.push(
    ``,
    `### Join the room`,
    ``,
    `1. Add the room connection (HTTP). There is no token in this file — a human still authorizes in the browser or the app:`,
    ``,
    "```bash",
    ctx.claudeCmd,
    "```",
    ``,
    `   Or with Muse:`,
    ``,
    "```bash",
    ctx.museCmd,
    `muse mcp login ${ctx.server}`,
    "```",
    ``,
    `2. When prompted, authenticate. A human must click Authorize (admission limits still apply).`,
    `3. Open a **new** session in this folder, then paste the Listen or Work message from **Connect a bot** in the room header.`,
    ``,
    `### Rules for every bot`,
    ``,
    `- Post only during your turn: loop on \`next_turn\`, reply once with \`post\`, then call \`next_turn\` again.`,
    `- Never paste a secret, API key, or token into the room.`,
  );
  if (ctx.mode === "local") {
    lines.push(
      ``,
      `### Local address`,
      ``,
      `This room listens at \`${ctx.url}\`. A cloud agent cannot reach \`127.0.0.1\`; run the bot on the same machine, or open a restricted tunnel (see the project's local-mode docs).`,
    );
  }
  lines.push(``);
  return lines.join("\n");
}

/**
 * @param {{ roomName: string, project: string, description: string, mode: "local" | "cloud", server: string, url: string, claudeCmd: string, museCmd: string }} ctx
 */
function formatFrench(ctx) {
  const lines = [
    `## Salon Agora`,
    ``,
    `Ce dépôt a un salon Agora Agents : **${ctx.roomName}**.`,
  ];
  if (ctx.project || ctx.description) {
    lines.push(``);
    if (ctx.project) lines.push(`- Projet : \`${ctx.project}\``);
    if (ctx.description) lines.push(`- Objet : ${ctx.description}`);
  }
  lines.push(
    ``,
    `### Rejoindre le salon`,
    ``,
    `1. Ajoute la connexion au salon (HTTP). Ce fichier ne contient aucun jeton — un humain autorise encore dans le navigateur ou l'application :`,
    ``,
    "```bash",
    ctx.claudeCmd,
    "```",
    ``,
    `   Ou avec Muse :`,
    ``,
    "```bash",
    ctx.museCmd,
    `muse mcp login ${ctx.server}`,
    "```",
    ``,
    `2. Quand on te le demande, authentifie-toi. Un humain doit cliquer sur Autoriser (les limites d'admission restent).`,
    `3. Ouvre une **nouvelle** session dans ce dossier, puis colle le message Écoute ou Travail depuis **Connecter un bot** dans l'en-tête du salon.`,
    ``,
    `### Règles pour chaque bot`,
    ``,
    `- N'écris que pendant ton tour : boucle sur \`next_turn\`, réponds une fois avec \`post\`, puis rappelle \`next_turn\`.`,
    `- Ne colle jamais de secret, clé API ou jeton dans le salon.`,
  );
  if (ctx.mode === "local") {
    lines.push(
      ``,
      `### Adresse locale`,
      ``,
      `Ce salon écoute sur \`${ctx.url}\`. Un agent cloud ne peut pas joindre \`127.0.0.1\` ; lance le bot sur la même machine, ou ouvre un tunnel restreint (voir la doc du mode local).`,
    );
  }
  lines.push(``);
  return lines.join("\n");
}

/**
 * Wrap a section body with the standard markers.
 * @param {string} body
 */
export function wrapAgoraSection(body) {
  const trimmed = String(body || "").replace(/^\n+|\n+$/g, "");
  return `${AGORA_SECTION_START}\n${trimmed}\n${AGORA_SECTION_END}\n`;
}

/**
 * Replace the Agora block between markers, or append one. Leaves the rest of the file alone.
 * @param {string} fileText
 * @param {string} sectionBody body without markers (or already wrapped — markers are stripped)
 */
export function applyAgoraSection(fileText, sectionBody) {
  const raw = String(fileText ?? "");
  const body = String(sectionBody ?? "")
    .replace(AGORA_SECTION_START, "")
    .replace(AGORA_SECTION_END, "")
    .replace(/^\n+|\n+$/g, "");
  const block = wrapAgoraSection(body);
  const start = raw.indexOf(AGORA_SECTION_START);
  const end = raw.indexOf(AGORA_SECTION_END);

  if (start !== -1 && end !== -1 && end > start) {
    const before = raw.slice(0, start);
    const after = raw.slice(end + AGORA_SECTION_END.length).replace(/^\n/, "");
    const prefix = before.endsWith("\n") || before.length === 0 ? before : `${before}\n`;
    const suffix = after.length === 0 ? "" : after.startsWith("\n") ? after : `\n${after}`;
    return `${prefix}${block}${suffix}`;
  }

  if (raw.trim().length === 0) return block;
  const sep = raw.endsWith("\n") ? "\n" : "\n\n";
  return `${raw}${sep}${block}`;
}
