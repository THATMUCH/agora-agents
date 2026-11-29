import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { createHash, randomBytes } from "node:crypto";
import type { WakeRequest } from "./launcher.js";
import type { RestState } from "./rest.js";

/**
 * Connexion automatique des bots (OAuth 2.1 + inscription dynamique, comme l'attendent les clients MCP).
 * Le bot ouvre le lien du salon, tu te connectes une fois (mail + mot de passe), et il reçoit un jeton
 * longue durée qu'il renouvelle tout seul. Rien n'est jamais à recopier ni à renouveler à la main.
 *
 * Ce fichier ne contient que la logique (testable) ; le stockage est injecté (voir oauthFirestore.ts).
 */

export const ACCESS_TTL_MS = 365 * 24 * 3600 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;
// Noms qu'un bot ne peut pas prendre : identifiants techniques et noms affichés de l'humain et de l'orchestrateur.
export const reservedIds = () => new Set(["human", "orchestrator", "system", "salon", slugify(AGENT_NAME), slugify(HUMAN_NAME)]);

export interface OAuthClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  createdAt: number;
}
export interface CodeRecord {
  clientId: string;
  redirectUri: string;
  challenge: string;
  botId: string;
  uid: string;
  exp: number;
}
export interface TokenRecord {
  kind: "access" | "refresh";
  botId: string;
  uid: string;
  /** null = lien avec jeton généré depuis l'interface (client sans OAuth) */
  clientId: string | null;
  exp: number | null;
}
/** How the bot joins the room: MCP client (pull) or model provider API (server push). Default mcp. */
export type BotConnectionMode = "mcp" | "api";

export interface BotRecord {
  id: string;
  name: string;
  subtitle: string;
  initials: string;
  color: string;
  ownerUid: string;
  createdAt: number;
  /** Repos en cours (voir rest.ts) : fin (ms epoch) et raison ; absents ou null = pas de repos. */
  restUntil?: number | null;
  restReason?: string | null;
  /** Dernière demande de réveil / d'arrêt faite depuis le chat (voir launcher.ts). */
  wake?: WakeRequest | null;
  /** mcp (default) = the bot polls MCP; api = the server calls a model provider. */
  mode?: BotConnectionMode;
  /** Provider id when mode is api (e.g. muse, openai, anthropic, gemini). */
  provider?: string;
  /** Model id when mode is api. */
  model?: string;
  /**
   * Optional custom base URL for OpenAI-compatible providers (validated against SSRF rules).
   * Never contains credentials. Empty / absent = provider default.
   */
  baseUrl?: string;
  /** True when a sealed API key is stored. Never the key itself. */
  hasApiKey?: boolean;
  /** Last presence touch (MCP tools or a successful API turn). */
  lastSeen?: number;
}

export interface OAuthStore {
  putClient(c: OAuthClient): Promise<void>;
  getClient(id: string): Promise<OAuthClient | null>;
  putCode(hash: string, rec: CodeRecord): Promise<void>;
  /** Lit ET supprime, de façon atomique : un code ne sert qu'une fois. */
  takeCode(hash: string): Promise<CodeRecord | null>;
  putToken(hash: string, rec: TokenRecord): Promise<void>;
  getToken(hash: string): Promise<TokenRecord | null>;
  getBot(id: string): Promise<BotRecord | null>;
  putBot(bot: BotRecord): Promise<void>;
  /** Mise à jour ciblée d'une fiche (le reste du document, présence comprise, est conservé). */
  updateBot(id: string, patch: Partial<BotRecord>): Promise<void>;
  /** Les bots d'un compte. */
  listBots(uid: string): Promise<BotRecord[]>;
  /** Supprime le bot ET tous ses jetons : il est déconnecté immédiatement. */
  deleteBot(id: string): Promise<void>;
}

export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
export const newSecret = (prefix: "sab" | "sar" | "sac") => `${prefix}_${randomBytes(24).toString("hex")}`;

export const ACCESS_TOKEN_RE = /^sab_[0-9a-f]{48}$/;

/**
 * Jeton d'un en-tête « Authorization: Bearer … », lu en temps linéaire.
 * « Bearer » est accepté quelle que soit la casse, puis un ou plusieurs blancs ; le jeton est tronqué.
 * Rien (ou seulement des blancs) donne undefined.
 */
export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const prefix = header.slice(0, 7).toLowerCase();
  const separator = prefix[6];
  if (!prefix.startsWith("bearer") || separator === undefined || separator.trim() !== "") return undefined;
  const token = header.slice(6).trim();
  return token || undefined;
}

/** Le jeton vient de l'en-tête « Authorization: Bearer » ou de l'URL (.../mcp/<jeton>) pour les clients sans OAuth. */
export function extractToken(authHeader: string | undefined, path: string): string | undefined {
  const bearer = bearerToken(authHeader);
  if (bearer) return bearer;
  return path.split("/").find((s) => ACCESS_TOKEN_RE.test(s));
}

// ---------- identité d'un bot ----------

export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/g, "");
}

const PALETTE = ["#5c6bf2", "#1f8fc7", "#2a9d6f", "#c2410c", "#9333ea", "#be185d", "#0f766e", "#a16207"];

export function botVisual(name: string): { initials: string; color: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 1)).toUpperCase();
  const h = parseInt(sha256(name.toLowerCase()).slice(0, 6), 16);
  return { initials, color: PALETTE[h % PALETTE.length] };
}

/** Creates the bot, or returns the caller's existing bot of the same name. `beforeNewBot` runs only when this call would create a bot. */
export async function upsertBot(store: OAuthStore, uid: string, rawName: string, rawSubtitle: string | undefined, now: number, beforeNewBot?: (uid: string) => Promise<void>): Promise<BotRecord> {
  const name = rawName.trim().slice(0, 40);
  const baseId = slugify(name);
  if (baseId.length < 2) throw new OAuthError("invalid_request", "Le nom du bot doit contenir au moins 2 lettres ou chiffres.");
  if (reservedIds().has(baseId)) throw new OAuthError("invalid_request", `« ${name} » est un nom réservé.`);
  // Chaque compte a ses propres bots : si un autre compte porte déjà ce nom, le tien reçoit un identifiant à lui (le nom affiché reste le même).
  let id = baseId;
  let existing = await store.getBot(id);
  if (existing && existing.ownerUid !== uid) {
    id = `${baseId.slice(0, 22)}-${uid.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
    existing = await store.getBot(id);
    if (existing && existing.ownerUid !== uid) throw new OAuthError("invalid_request", "Ce nom est déjà pris, essaie-en un autre.");
  }
  const subtitle = (rawSubtitle ?? "").trim().slice(0, 60) || existing?.subtitle || "Bot MCP";
  if (!existing && beforeNewBot) await beforeNewBot(uid);
  const bot: BotRecord = { id, name, subtitle, ...botVisual(name), ownerUid: uid, createdAt: existing?.createdAt ?? now, restUntil: existing?.restUntil ?? null, restReason: existing?.restReason ?? null };
  await store.putBot(bot);
  return bot;
}

/** Renomme un de TES bots (son identifiant et son historique ne changent pas : les anciens messages portent le nouveau nom). */
export async function renameBot(store: OAuthStore, uid: string, botId: string, rawName: string, rawSubtitle?: string): Promise<BotRecord> {
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid) throw new OAuthError("invalid_request", "Bot introuvable.");
  const name = rawName.trim().replace(/\s+/g, " ").slice(0, 40);
  const slug = slugify(name);
  if (slug.length < 2) throw new OAuthError("invalid_request", "Le nom doit contenir au moins 2 lettres ou chiffres.");
  if (reservedIds().has(slug)) throw new OAuthError("invalid_request", `« ${name} » est un nom réservé.`);
  // Les @mentions se font par le nom : deux bots du même nom seraient ambigus.
  const others = (await store.listBots(uid)).filter((b) => b.id !== botId);
  if (others.some((b) => slugify(b.name) === slug)) throw new OAuthError("invalid_request", `Un autre de tes bots s'appelle déjà « ${name} ».`);
  const subtitle = rawSubtitle === undefined ? bot.subtitle : rawSubtitle.trim().slice(0, 60) || "Bot MCP";
  const next: BotRecord = { ...bot, name, subtitle, ...botVisual(name) };
  await store.putBot(next);
  return next;
}

/** Retire un de TES bots : sa fiche et ses jetons disparaissent, il est déconnecté tout de suite. */
export async function removeBot(store: OAuthStore, uid: string, botId: string): Promise<void> {
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid) throw new OAuthError("invalid_request", "Bot introuvable.");
  await store.deleteBot(botId);
}

/**
 * Met un de TES bots en repos (ou le réveille avec `rest = null`) : Maestro ne lui donnera plus la parole
 * et le salon l'affichera « en repos » jusqu'à l'heure de fin. Mise à jour ciblée : sa présence est conservée.
 */
export async function setBotRest(store: OAuthStore, uid: string, botId: string, rest: RestState | null): Promise<void> {
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid) throw new OAuthError("invalid_request", "Bot introuvable.");
  await store.updateBot(botId, { restUntil: rest?.until ?? null, restReason: rest?.reason || null });
}

// ---------- inscription dynamique du client (RFC 7591) ----------

const FORBIDDEN_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "about:", "blob:"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 300) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash || FORBIDDEN_SCHEMES.has(u.protocol)) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return LOOPBACK.has(u.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol); // application installée (schéma personnalisé)
}

/**
 * L'adresse de retour demandée est-elle autorisée ? Correspondance exacte avec une adresse enregistrée, sauf pour une
 * adresse locale (http sur localhost / 127.0.0.1 / [::1]) : les outils en ligne de commande choisissent un PORT différent
 * à chaque connexion (RFC 8252, § 7.3) et souvent un dernier segment de chemin aléatoire (/oauth/callback/<jeton>).
 * Pour une adresse locale, on compare donc le schéma, la machine et le dossier du chemin, pas le port ni le dernier segment.
 * Seul un programme tournant sur ta machine peut recevoir ce retour.
 */
/** Dossier d'un chemin : « /oauth/callback/abc » → « /oauth/callback ». */
const parentPath = (p: string) => p.replace(/\/[^/]*$/, "") || "/";

export function redirectAllowed(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let want: URL;
  try {
    want = new URL(requested);
  } catch {
    return false;
  }
  if (want.protocol !== "http:" || !LOOPBACK.has(want.hostname)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return u.protocol === "http:" && u.hostname === want.hostname && parentPath(u.pathname) === parentPath(want.pathname);
    } catch {
      return false;
    }
  });
}

export async function registerClient(store: OAuthStore, body: unknown, now: number) {
  const b = (body ?? {}) as Record<string, unknown>;
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5 || !uris.every(validRedirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris : 1 à 5 adresses valides (https, ou http sur localhost).");
  }
  const name = typeof b.client_name === "string" && b.client_name.trim() ? b.client_name.trim().slice(0, 80) : "Bot MCP";
  const clientId = `sac_${randomBytes(16).toString("hex")}`;
  await store.putClient({ clientId, name, redirectUris: [...uris], createdAt: now });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: uris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

// ---------- autorisation (le bot t'envoie sur la page de connexion) ----------

export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  responseType: string;
}

export async function checkAuthorize(store: OAuthStore, p: AuthorizeParams): Promise<OAuthClient> {
  const client = p.clientId ? await store.getClient(p.clientId) : null;
  if (!client) throw new OAuthError("invalid_client", "Application inconnue : le bot doit d'abord s'enregistrer.", 401);
  // Redirection : correspondance exacte avec ce que le client a enregistré (jamais de redirection libre).
  if (!redirectAllowed(client.redirectUris, p.redirectUri)) throw new OAuthError("invalid_request", "redirect_uri non enregistrée pour cette application.");
  if (p.responseType !== "code") throw new OAuthError("unsupported_response_type", "Seul response_type=code est accepté.");
  if (p.codeChallengeMethod !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.codeChallenge)) {
    throw new OAuthError("invalid_request", "PKCE (code_challenge S256) obligatoire.");
  }
  return client;
}

const withParams = (base: string, params: Record<string, string | undefined>) => {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
};

export function denyUrl(p: AuthorizeParams): string {
  return withParams(p.redirectUri, { error: "access_denied", state: p.state });
}

export async function approve(
  store: OAuthStore,
  input: { uid: string; params: AuthorizeParams; botName: string; subtitle?: string },
  now: number,
  beforeNewBot?: (uid: string) => Promise<void>,
): Promise<{ redirectUrl: string; bot: BotRecord }> {
  await checkAuthorize(store, input.params);
  const bot = await upsertBot(store, input.uid, input.botName, input.subtitle, now, beforeNewBot);
  const code = newSecret("sac");
  await store.putCode(sha256(code), {
    clientId: input.params.clientId,
    redirectUri: input.params.redirectUri,
    challenge: input.params.codeChallenge,
    botId: bot.id,
    uid: input.uid,
    exp: now + CODE_TTL_MS,
  });
  return { redirectUrl: withParams(input.params.redirectUri, { code, state: input.params.state }), bot };
}

// ---------- jetons ----------

export async function issueTokens(store: OAuthStore, botId: string, uid: string, clientId: string | null, now: number, withRefresh = true) {
  const access = newSecret("sab");
  await store.putToken(sha256(access), { kind: "access", botId, uid, clientId, exp: now + ACCESS_TTL_MS });
  let refresh: string | undefined;
  if (withRefresh) {
    refresh = newSecret("sar");
    await store.putToken(sha256(refresh), { kind: "refresh", botId, uid, clientId, exp: null });
  }
  return { access, refresh };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function exchange(store: OAuthStore, form: Record<string, unknown>, now: number) {
  const grant = str(form.grant_type);
  const clientId = str(form.client_id);

  if (grant === "authorization_code") {
    const rec = await store.takeCode(sha256(str(form.code)));
    if (!rec || rec.exp < now) throw new OAuthError("invalid_grant", "Code inconnu, expiré ou déjà utilisé.");
    if (rec.clientId !== clientId) throw new OAuthError("invalid_grant", "Ce code n'a pas été délivré à cette application.");
    if (rec.redirectUri !== str(form.redirect_uri)) throw new OAuthError("invalid_grant", "redirect_uri différente de la demande d'origine.");
    if (!str(form.code_verifier) || pkceChallenge(str(form.code_verifier)) !== rec.challenge) {
      throw new OAuthError("invalid_grant", "Vérification PKCE échouée.");
    }
    return tokenResponse(await issueTokens(store, rec.botId, rec.uid, rec.clientId, now));
  }

  if (grant === "refresh_token") {
    const refresh = str(form.refresh_token);
    const rec = refresh ? await store.getToken(sha256(refresh)) : null;
    if (!rec || rec.kind !== "refresh") throw new OAuthError("invalid_grant", "Jeton de renouvellement inconnu ou révoqué.");
    if (rec.clientId && rec.clientId !== clientId) throw new OAuthError("invalid_grant", "Ce jeton n'appartient pas à cette application.");
    if (!(await store.getBot(rec.botId))) throw new OAuthError("invalid_grant", "Ce bot a été retiré du salon.");
    const { access } = await issueTokens(store, rec.botId, rec.uid, rec.clientId, now, false);
    return tokenResponse({ access, refresh });
  }

  throw new OAuthError("unsupported_grant_type", "grant_type accepté : authorization_code ou refresh_token.");
}

const tokenResponse = ({ access, refresh }: { access: string; refresh?: string }) => ({
  access_token: access,
  token_type: "Bearer",
  expires_in: Math.floor(ACCESS_TTL_MS / 1000),
  ...(refresh ? { refresh_token: refresh } : {}),
  scope: "salon",
});

/** Qui est derrière ce jeton ? null = inconnu, expiré ou bot retiré. */
export async function authenticate(store: OAuthStore, token: string | undefined, now: number): Promise<{ id: string; name: string; ownerUid: string } | null> {
  if (!token || !ACCESS_TOKEN_RE.test(token)) return null;
  const rec = await store.getToken(sha256(token));
  if (!rec || rec.kind !== "access" || (rec.exp !== null && rec.exp < now)) return null;
  const bot = await store.getBot(rec.botId);
  return bot ? { id: bot.id, name: bot.name, ownerUid: bot.ownerUid } : null;
}

/** Lien avec jeton pour un bot dont le client ne sait pas faire OAuth (généré depuis l'interface, par un membre). */
export async function createLinkToken(store: OAuthStore, uid: string, name: string, subtitle: string | undefined, now: number, beforeNewBot?: (uid: string) => Promise<void>) {
  const bot = await upsertBot(store, uid, name, subtitle, now, beforeNewBot);
  const { access } = await issueTokens(store, bot.id, uid, null, now, false);
  return { bot, token: access };
}
