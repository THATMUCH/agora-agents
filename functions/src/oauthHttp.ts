import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import {
  OAuthError,
  approve,
  checkAuthorize,
  createLinkToken,
  denyUrl,
  exchange,
  removeBot,
  renameBot,
  registerClient,
  setBotRest,
  slugify,
  type AuthorizeParams,
} from "./oauthCore.js";
import { ackWake, authenticateLauncher, createLauncherToken, pendingWakes, requestWake } from "./launcher.js";
import { assertCanAdmit } from "./admission/guard.js";
import { isAllowed } from "./access.js";
import { cleanRestRequest } from "./rest.js";
import { ensureWorkspace, launcherStore, oauthStore } from "./oauthFirestore.js";

const REGION = "europe-west1";

/** Adresse publique du salon (Hosting). Fixée par le projet, jamais déduite de l'appel reçu. */
export const publicOrigin = () => process.env.PUBLIC_ORIGIN || `https://${process.env.GCLOUD_PROJECT}.web.app`;

/** Un appelant connecté (compte Firebase), sinon refus. Chaque compte n'accède qu'à ses propres salons et bots. */
export function requireUser(request: CallableRequest): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Connexion requise.");
  if (!isAllowed(request.auth?.token.email)) throw new HttpsError("permission-denied", "Ce compte n'est pas autorisé sur cette instance (ALLOWED_EMAILS).");
  return uid;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");
const toParams = (d: Record<string, unknown>): AuthorizeParams => ({
  clientId: s(d.client_id),
  redirectUri: s(d.redirect_uri),
  state: s(d.state) || undefined,
  codeChallenge: s(d.code_challenge),
  codeChallengeMethod: s(d.code_challenge_method),
  responseType: s(d.response_type),
});

/** Counts a new bot. Reconnecting an existing bot does not call this. */
const admitNewBot = (uid: string) => assertCanAdmit("bot", uid, Date.now());

const oauthFail = (e: unknown): never => {
  if (e instanceof OAuthError) throw new HttpsError("invalid-argument", e.message);
  throw e;
};

/**
 * Découverte + inscription + échange de jetons. Atteinte par le site (Hosting) :
 *   /.well-known/*  /register  /token
 * La page de connexion (/authorize) est celle de l'application ; elle appelle oauthPrepare / oauthApprove.
 */
export const oauth = onRequest({ region: REGION, invoker: "public", cors: true, maxInstances: 5, timeoutSeconds: 30 }, async (req, res) => {
  const origin = publicOrigin();
  res.set("Cache-Control", "no-store");

  if (req.method === "GET" && req.path.startsWith("/.well-known/oauth-protected-resource")) {
    res.json({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"], scopes_supported: ["salon"] });
    return;
  }
  if (req.method === "GET" && req.path.startsWith("/.well-known/oauth-authorization-server")) {
    res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      registration_endpoint: `${origin}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["salon"],
    });
    return;
  }

  if (req.method === "POST" && (req.path === "/register" || req.path === "/token")) {
    try {
      const store = oauthStore();
      if (req.path === "/register") {
        res.status(201).json(await registerClient(store, req.body, Date.now()));
      } else {
        res.set("Pragma", "no-cache").json(await exchange(store, (req.body ?? {}) as Record<string, unknown>, Date.now()));
      }
    } catch (e) {
      if (e instanceof OAuthError) {
        res.status(e.status).json({ error: e.code, error_description: e.message });
      } else {
        console.error("oauth error", e);
        res.status(500).json({ error: "server_error", error_description: "Erreur interne." });
      }
    }
    return;
  }

  res.status(404).json({ error: "not_found" });
});

const callableOpts = { region: REGION, invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };

/** Première connexion d'un compte : prépare son espace (un salon « Général »). */
export const joinSalonCall = onCall(callableOpts, async (request) => {
  await ensureWorkspace(requireUser(request));
  return { member: true, owner: true };
});

/** La page /authorize vérifie la demande du bot et propose un nom (rien n'est créé à ce stade). */
export const oauthPrepare = onCall(callableOpts, async (request) => {
  requireUser(request);
  const params = toParams(request.data ?? {});
  try {
    const store = oauthStore();
    const client = await checkAuthorize(store, params);
    // Reconnecter un bot existant (même nom = même identité et même historique) plutôt que d'en créer un nouveau.
    const existingBots = (await store.listBots(requireUser(request))).map((b) => ({ name: b.name, subtitle: b.subtitle }));
    return { clientName: client.name, suggestedName: client.name, existingBots, redirectHost: new URL(params.redirectUri).host || params.redirectUri, denyUrl: denyUrl(params) };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Tu autorises : le bot est enregistré dans le salon et reçoit un code à échanger contre ses jetons. */
export const oauthApprove = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const d = (request.data ?? {}) as Record<string, unknown>;
  try {
    const { redirectUrl, bot } = await approve(oauthStore(), { uid, params: toParams(d), botName: s(d.bot_name), subtitle: s(d.subtitle) || undefined }, Date.now(), admitNewBot);
    return { redirectUrl, botId: bot.id };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Pour un bot dont l'appli ne sait pas faire la connexion automatique : un lien unique avec jeton, montré une seule fois. */
export const createBotLink = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const name = s(request.data?.name);
  if (slugify(name).length < 2) throw new HttpsError("invalid-argument", "Donne un nom au bot (2 caractères minimum).");
  try {
    const { bot, token } = await createLinkToken(oauthStore(), uid, name, s(request.data?.subtitle) || undefined, Date.now(), admitNewBot);
    return { botId: bot.id, url: `${publicOrigin()}/mcp/${token}` };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Renomme un de tes bots (même identifiant, même historique). */
export const renameBotCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  try {
    const bot = await renameBot(oauthStore(), uid, s(request.data?.botId), s(request.data?.name), request.data?.subtitle === undefined ? undefined : s(request.data.subtitle));
    return { botId: bot.id, name: bot.name };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Retire un de tes bots : il est déconnecté immédiatement (ses jetons sont supprimés). */
export const removeBotCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  try {
    await removeBot(oauthStore(), uid, s(request.data?.botId));
    return { ok: true };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Met un de tes bots en repos (`until` + `reason`) ou le réveille (`until` absent ou null). */
export const setBotRestCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const until = request.data?.until;
  try {
    if (until === null || until === undefined) {
      await setBotRest(oauthStore(), uid, s(request.data?.botId), null);
      return { ok: true, resting: false };
    }
    const clean = cleanRestRequest({ until, reason: request.data?.reason }, Date.now());
    if (!clean.ok) throw new HttpsError("invalid-argument", clean.error);
    await setBotRest(oauthStore(), uid, s(request.data?.botId), clean.rest);
    return { ok: true, resting: true, until: clean.rest.until };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Réveille (`start`) ou endort (`stop`) un de tes bots : dépose la demande, le lanceur de ta machine l'exécute. */
export const requestWakeCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  try {
    const wake = await requestWake(oauthStore(), uid, s(request.data?.botId), s(request.data?.action) as "start" | "stop", Date.now());
    return { ok: true, requestedAt: wake.requestedAt };
  } catch (e) {
    return oauthFail(e);
  }
});

/** Crée (ou remplace) le jeton du lanceur de ta machine ; montré une seule fois. */
export const createLauncherTokenCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const token = await createLauncherToken(launcherStore(), uid, Date.now());
  return { token, url: publicOrigin() };
});

/**
 * Point d'entrée du lanceur local (jeton « sal_… » en Bearer) :
 *   GET  /launcher/poll  -> demandes de réveil / d'arrêt en attente
 *   POST /launcher/ack   -> { botId, requestedAt, state: started | stopped | failed, error? }
 */
export const launcher = onRequest({ region: REGION, invoker: "public", cors: true, maxInstances: 3, timeoutSeconds: 30 }, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const store = launcherStore();
    const uid = await authenticateLauncher(store, req.get("authorization"));
    if (!uid) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    if (req.method === "GET" && req.path === "/launcher/poll") {
      res.json({ pending: await pendingWakes(store, uid, Date.now()) });
      return;
    }
    if (req.method === "POST" && req.path === "/launcher/ack") {
      res.json({ ok: await ackWake(store, uid, (req.body ?? {}) as Record<string, unknown>) });
      return;
    }
    res.status(404).json({ error: "not_found" });
  } catch (e) {
    if (e instanceof OAuthError) {
      res.status(e.status).json({ error: e.code, error_description: e.message });
    } else {
      console.error("launcher error", e);
      res.status(500).json({ error: "server_error" });
    }
  }
});
