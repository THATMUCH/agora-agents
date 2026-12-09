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
const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MARKER_RE = /<!--\s*agora-room:(?:start|end)\s*-->/gi;
/** DNS / IPv4 hostnames after WHATWG lowercasing; labels must be non-empty. */
const SAFE_HOSTNAME_RE = /^[a-z0-9.-]+$/;
/** Unbracketed IPv6 as returned by URL.hostname (e.g. ::1). */
const IPV6_HOSTNAME_RE = /^[0-9a-f:.]+$/;
/** Bracketed IPv6 literal (e.g. [::1]). */
const IPV6_BRACKET_RE = /^\[[0-9a-f:.]+\]$/;

/** @param {string} origin */
export function mcpUrl(origin) {
  return `${String(origin || "").replace(/\/+$/, "")}/mcp`;
}

/**
 * Single-quote a value for a POSIX shell command (escape embedded quotes).
 * @param {string} value
 */
export function shellSingleQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * True when the hostname is safe to embed in a shell command (no metacharacters).
 * @param {string} hostname
 */
export function isSafeHostname(hostname) {
  const host = String(hostname || "");
  if (!host) return false;
  if (IPV6_HOSTNAME_RE.test(host) || IPV6_BRACKET_RE.test(host)) return true;
  if (!SAFE_HOSTNAME_RE.test(host)) return false;
  // Labels non-empty: no leading/trailing/doubled dots.
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return false;
  return true;
}

/** @param {"local" | "cloud"} mode */
export function serverNameForMode(mode) {
  return mode === "local" ? "agora-local" : "salon";
}

/**
 * Strip every Agora marker occurrence (global). Used before writing body text.
 * @param {string} text
 */
export function stripAgoraMarkers(text) {
  return String(text ?? "").replace(MARKER_RE, "");
}

/**
 * Neutralise characters that would break markdown, HTML comments, or inline code.
 * @param {unknown} value
 * @param {number} max
 */
function oneLine(value, max) {
  if (typeof value !== "string") return "";
  // Strip HTML/markdown metacharacters in one pass. A separate <!-- / --> replace
  // is redundant and trips CodeQL (incomplete multi-character sanitization).
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[<>`]/g, "")
    .slice(0, max);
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
 * Parse and accept a public room origin for shell commands in the section.
 * http/https only, no credentials, no query/hash, path `/` or `/mcp` (optional trailing slash).
 * Returns the canonical `url.origin` (scheme + host + port).
 * @param {string} raw
 * @returns {{ ok: true, origin: string, hostname: string } | { ok: false, error: string }}
 */
export function parseRoomOrigin(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return { ok: false, error: "Missing origin (e.g. https://my-project.web.app or http://127.0.0.1:4517)." };
  // WHATWG URL parsers may ignore embedded newlines; reject any whitespace so a fence cannot break out.
  if (/\s/.test(trimmed)) {
    return { ok: false, error: "Origin must not contain whitespace." };
  }

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid origin URL." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Origin must use http or https." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Origin must not include credentials." };
  }
  if (url.search || url.hash) {
    return { ok: false, error: "Origin must not include a query or hash." };
  }

  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/" && path !== "/mcp") {
    return { ok: false, error: "Origin path must be / or /mcp only (no token link)." };
  }

  // Optional port is already numeric when URL parsed; reject empty or odd host:port forms.
  if (url.port && !/^\d{1,5}$/.test(url.port)) {
    return { ok: false, error: "Origin port must be numeric." };
  }

  // Refuse shell metacharacters that WHATWG still allows in a hostname (; ` & ' " $ () …).
  if (!isSafeHostname(url.hostname)) {
    return { ok: false, error: "Origin hostname must be a DNS name, IPv4 address, or IPv6 literal." };
  }

  // Token-like path segments are already rejected by the path check; keep a belt for odd hosts.
  if (/sa[bclr]_[0-9a-f]{20,}/i.test(trimmed)) {
    return { ok: false, error: "Refusing to write a token or secret link. Use the public /mcp address only." };
  }

  return { ok: true, origin: url.origin, hostname: url.hostname };
}

/**
 * True when the hostname is loopback (local mode address).
 * @param {string} hostname
 */
export function isLoopbackHostname(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/**
 * Accept an MCP server name safe to paste into a bash command line.
 * @param {unknown} value
 * @returns {{ ok: true, name: string } | { ok: false, error: string }}
 */
export function parseServerName(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, name: "" };
  }
  const name = typeof value === "string" ? value.trim() : "";
  if (!SERVER_NAME_RE.test(name)) {
    return { ok: false, error: "Server name must match ^[A-Za-z0-9_-]{1,40}$." };
  }
  return { ok: true, name };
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

  const parsedServer = parseServerName(input.serverName);
  const server = (parsedServer.ok && parsedServer.name) || serverNameForMode(mode);

  // Never paste an unvalidated origin into the bash fence (CLI validates first; UI uses window.location.origin).
  const parsedOrigin = parseRoomOrigin(input.origin);
  if (!parsedOrigin.ok) {
    return lang === "fr"
      ? "Impossible de générer la section Agora : origine invalide.\n"
      : "Cannot generate the Agora section: invalid origin.\n";
  }
  const url = mcpUrl(parsedOrigin.origin);
  const quotedUrl = shellSingleQuote(url);
  const claudeCmd = `claude mcp add --scope project --transport http ${server} ${quotedUrl}`;
  const museCmd = `muse mcp add ${server} --url ${quotedUrl}`;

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
  const trimmed = stripAgoraMarkers(String(body || "")).replace(/^\n+|\n+$/g, "");
  return `${AGORA_SECTION_START}\n${trimmed}\n${AGORA_SECTION_END}\n`;
}

/**
 * Replace the Agora block between markers, or append one. Leaves the rest of the file alone.
 * @param {string} fileText
 * @param {string} sectionBody body without markers (or already wrapped — markers are stripped)
 */
export function applyAgoraSection(fileText, sectionBody) {
  const raw = String(fileText ?? "");
  const body = stripAgoraMarkers(String(sectionBody ?? "")).replace(/^\n+|\n+$/g, "");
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
