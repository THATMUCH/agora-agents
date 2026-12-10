/**
 * Le Agora Agents sur ta machine : un seul processus remplace Hosting, Auth, Firestore et les Cloud Functions.
 * Il écoute uniquement sur 127.0.0.1. Le code de `functions/` est repris tel quel (voir local/build.mjs).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import * as exported from "../../functions/src/index.js";
import { createLauncherToken } from "../../functions/src/launcher.js";
import { ensureWorkspace, launcherStore, oauthStore } from "../../functions/src/oauthFirestore.js";
import { useDatabase } from "./admin.js";
import { Agents } from "./agents.js";
import { BotCommands } from "./botCommands.js";
import { DocDb } from "./db.js";
import { openDoor } from "./door.js";
import { Guide, type GuideActions } from "./guide.js";
import { HttpsError, LOCAL_EMAIL, matchPath, useSecrets, type LocalFunction } from "./functionsShim.js";
import { adapt, json, readBody, readRaw } from "./http.js";
import { Settings, type SecretBox } from "./settings.js";
import type { Terminal } from "./terminal.js";
import { Forbidden, LOCAL_UID, readForUi, writeForUi } from "./uiApi.js";

export const DEFAULT_PORT = 4517;
const MAX_BODY = 1_000_000;

const functions = exported as unknown as Record<string, LocalFunction>;

export interface ServerOptions {
  dataDir: string;
  uiDir: string;
  port?: number;
  secretBox?: SecretBox | null;
  env?: Record<string, string | undefined>;
  /** Un bot demande à se connecter depuis le navigateur : l'application affiche la demande dans SA fenêtre. */
  onAuthorizeRequest?: (url: string) => void;
  /** Ce que l'application sait brancher : active le branchement guidé (« @Maestro ajoute un agent »). */
  guide?: GuideActions;
  /** Le moteur des commandes, quand une interface permet de les valider (le panneau de l'application). */
  terminal?: Terminal;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const COOKIE = "agora_ui";
/** Une demande de connexion attend au plus le temps de vie d'un code ; au-delà, on l'oublie. */
const AUTHORIZE_TTL_MS = 10 * 60 * 1000;
/** L'onglet du navigateur recharge toutes les 2 s : sans nouvelle depuis ce délai, on le considère fermé. */
const TAB_GONE_MS = 15_000;
const MAX_WAITING = 20;
/** Un message n'attend pas le trousseau plus longtemps : sans réponse, l'orchestrateur continue en mode simple. */
const KEY_WAIT_MS = 10_000;

const page = (title: string, text: string, head = "") =>
  `<!doctype html><html lang="fr"><meta charset="utf-8">${head}<title>${title}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.3rem">${title}</h1><p>${text}</p></body></html>`;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Les mêmes adresses que les réécritures de `firebase.json`. */
function route(path: string): string | null {
  if (path.startsWith("/routines/hook/")) return "routineWebhook";
  if (path.startsWith("/bridge/telegram/")) return "telegramBridgeWebhook";
  if (path.startsWith("/share/")) return "roomShare";
  if (path === "/mcp" || path.startsWith("/mcp/")) return "mcp";
  if (path.startsWith("/launcher/")) return "launcher";
  if (path.startsWith("/.well-known/") || path === "/register" || path === "/token") return "oauth";
  return null;
}

export async function startServer(options: ServerOptions) {
  mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
  const db = new DocDb(join(options.dataDir, "salon.db"));
  const settings = new Settings(join(options.dataDir, "settings.json"), options.secretBox ?? null, options.env ?? {});
  const uiToken = randomBytes(32).toString("hex");
  const uiDir = resolve(options.uiDir);
  const streams = new Set<ServerResponse>();
  let origin = "";
  let hosts: string[] = [];

  useDatabase(db);
  // Une instance locale n'a qu'une personne : la liste d'accès de la version hébergée ne s'applique pas.
  process.env.ALLOWED_EMAILS = "*";
  // Lets API-bot SSRF rules allow private / loopback base URLs (Ollama, LM Studio).
  // The Connect UI reaches createApiBot / listApiModels through /api/call/* below.
  process.env.AGORA_LOCAL = "1";
  // Key that seals per-bot provider API keys. Prefer env; otherwise a private file in the data dir.
  const botCryptoFile = join(options.dataDir, "bot-api-crypto.key");
  const botCryptoKey =
    (options.env ?? process.env).BOT_API_CRYPTO_KEY?.trim() ||
    (existsSync(botCryptoFile)
      ? readFileSync(botCryptoFile, "utf8").trim()
      : (() => {
          const key = randomBytes(32).toString("hex");
          writeFileSync(botCryptoFile, key, { mode: 0o600 });
          return key;
        })());
  process.env.BOT_API_CRYPTO_KEY = botCryptoKey;
  useSecrets((name) => {
    if (name === "BOT_API_CRYPTO_KEY") return botCryptoKey;
    if (name !== "AI_API_KEY") return "";
    try {
      return settings.key();
    } catch (e) {
      console.error("Réglage de l'IA invalide :", (e as Error).message);
      return "";
    }
  });
  await ensureWorkspace(LOCAL_UID);
  const agents = new Agents(db, oauthStore());
  await agents.revokeSessions();
  const commands = options.terminal?.available ? new BotCommands(db, agents, options.terminal) : null;
  const roomActivity = new Set<() => void>();
  const keyReady = () => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((done) => (timer = setTimeout(done, KEY_WAIT_MS)));
    return Promise.race([settings.unlock(), late]).finally(() => {
      clearTimeout(timer);
      applyAi();
    });
  };
  /** Les fonctions lisent le choix de l'IA dans l'environnement, comme dans la version hébergée. */
  const applyAi = () => {
    try {
      const { provider, model, baseUrl } = settings.ai();
      Object.assign(process.env, { AI_PROVIDER: provider, AI_MODEL: model, AI_BASE_URL: baseUrl });
    } catch (e) {
      console.error("Réglage de l'IA invalide :", (e as Error).message);
    }
  };

  const guide = options.guide ? new Guide(db, options.guide) : null;
  db.onCreated((path, data) => {
    const message = matchPath("rooms/{roomId}/messages/{msgId}", path);
    if (message) roomActivity.forEach((listener) => listener());
    const run = () => {
      for (const [name, fn] of Object.entries(functions)) {
        if (fn.kind !== "created") continue;
        const params = matchPath(fn.pattern, path);
        if (params) void keyReady().then(() => fn.handler({ data: { data: () => data }, params })).catch((e) => console.error(name, e));
      }
    };
    // Un message de l'humain qui fait partie du branchement guidé ne passe pas à l'orchestration habituelle.
    if (guide && message && data.authorId === "human" && data.kind === "text") {
      return void guide
        .onHumanMessage(message.roomId, String(data.text ?? ""))
        .catch((e) => (console.error("Guide de branchement", e), false))
        .then((handled) => handled || run());
    }
    run();
  });
  db.onChanged((collections) => {
    void guide?.onChanged(collections).catch((e) => console.error("Guide de branchement", e));
    for (const res of streams) res.write(`data: ${JSON.stringify(collections)}\n\n`);
  });
  const runSchedules = () =>
    Promise.all(Object.entries(functions).map(([name, fn]) => (fn.kind === "schedule" ? fn.handler().catch((e) => console.error(name, e)) : undefined)));
  const timer = setInterval(() => void runSchedules(), 60_000);
  const heartbeat = setInterval(() => streams.forEach((res) => res.write(": en vie\n\n")), 25_000);

  /**
   * L'onglet du navigateur ouvert par un bot attend ici la décision prise dans l'application, puis rend lui-même
   * la réponse au bot (redirection OAuth habituelle) : aucun code à copier, aucun second onglet.
   */
  const waiting = new Map<string, { created: number; seen: number; deny?: string; outcome?: string }>();
  const keyOf = (clientId: unknown, challenge: unknown) => (clientId && challenge ? `${String(clientId)} ${String(challenge)}` : "");
  const listening = (key: string) => {
    const entry = waiting.get(key);
    return entry && !entry.outcome && Date.now() - entry.seen < TAB_GONE_MS ? entry : null;
  };

  function browserAuthorize(url: URL, res: ServerResponse, ask: (url: string) => void) {
    const now = Date.now();
    for (const [key, entry] of waiting) if (now - entry.created > AUTHORIZE_TTL_MS) waiting.delete(key);
    const key = keyOf(url.searchParams.get("client_id"), url.searchParams.get("code_challenge"));
    const entry = waiting.get(key);
    if (entry?.outcome) {
      waiting.delete(key);
      res.writeHead(303, { Location: entry.outcome, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
    if (!key || (!entry && waiting.size >= MAX_WAITING)) return res.end(page("Demande impossible", "Relance la connexion depuis ton bot."));
    // Première visite, ou onglet rouvert : on (ré)affiche la demande dans l'application.
    if (!entry || now - entry.seen >= TAB_GONE_MS) ask(`${origin}${url.pathname}${url.search}`);
    waiting.set(key, { ...entry, created: entry?.created ?? now, seen: now });
    return res.end(
      page(
        "Un bot demande à se connecter",
        "Retourne dans l'application <strong>Agora Agents</strong> pour l'autoriser ou le refuser. Garde cet onglet ouvert : il terminera la connexion tout seul.",
        '<meta http-equiv="refresh" content="2">',
      ),
    );
  }

  /** Ce que la réponse d'une fonction devient quand un onglet attend la décision. */
  function afterCall(name: string, body: Record<string, unknown>, result: unknown) {
    if (name !== "oauthPrepare" && name !== "oauthApprove") return result;
    const entry = listening(keyOf(body.client_id, body.code_challenge));
    if (!entry) return result;
    if (name === "oauthPrepare") {
      entry.deny = (result as { denyUrl: string }).denyUrl;
      return { ...(result as object), denyUrl: `${origin}/refuser?${new URLSearchParams({ client_id: String(body.client_id), code_challenge: String(body.code_challenge) })}` };
    }
    entry.outcome = (result as { redirectUrl: string }).redirectUrl;
    return { ...(result as object), handledByBrowser: true };
  }

  const isUi = (req: IncomingMessage) => {
    const value = req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]+)`))?.[1] ?? "";
    return same(value, uiToken);
  };

  const sendFile = (res: ServerResponse, file: string) => {
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": file.endsWith(".html") ? "no-store" : "max-age=3600",
    });
    createReadStream(file).pipe(res);
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Seule notre adresse est acceptée : un site web ne peut pas viser le salon par un autre nom de domaine.
    if (!hosts.includes(req.headers.host ?? "")) return json(res, 403, { error: "forbidden_host" });
    const from = req.headers.origin;
    if (from && !hosts.some((h) => from === `http://${h}`)) return json(res, 403, { error: "forbidden_origin" });
    const url = new URL(req.url ?? "/", origin);
    const path = url.pathname;

    if (req.method === "GET" && path === "/ui-login") {
      if (!same(url.searchParams.get("key") ?? "", uiToken)) return json(res, 403, { error: "forbidden" });
      res.writeHead(303, { "Set-Cookie": `${COOKIE}=${uiToken}; HttpOnly; SameSite=Strict; Path=/`, Location: "/", "Cache-Control": "no-store" });
      return res.end();
    }

    if (path.startsWith("/routines/hook/") || path.startsWith("/bridge/telegram/")) {
      const fn = path.startsWith("/bridge/telegram/") ? functions.telegramBridgeWebhook : functions.routineWebhook;
      if (fn?.kind !== "request") return json(res, 404, { error: "not_found" });
      const rawBody = req.method === "POST" ? await readRaw(req, MAX_BODY) : "";
      return fn.handler(...adapt(req, res, path, undefined, { rawBody }));
    }

    const name = route(path);
    if (name) {
      const fn = functions[name];
      if (fn?.kind !== "request") return json(res, 404, { error: "not_found" });
      const body = req.method === "POST" ? await readBody(req, MAX_BODY) : undefined;
      // Commands port only on local desktop MCP: remote door never gets it; cloud never sets AGORA_LOCAL + localDesktop.
      return fn.handler(
        ...adapt(req, res, path, body, name === "mcp" && commands ? { commands, localDesktop: true } : {}),
      );
    }

    if (path.startsWith("/api/")) {
      if (!isUi(req)) return json(res, 401, { error: { code: "unauthenticated", message: "Ouvre le salon depuis l'application." } });
      if (req.method === "GET" && path === "/api/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write("retry: 1000\n\n");
        streams.add(res);
        res.on("close", () => streams.delete(res));
        return;
      }
      if (req.method !== "POST") return json(res, 405, { error: { code: "method", message: "POST attendu." } });
      const body = await readBody(req, MAX_BODY);
      if (path === "/api/db/query") return json(res, 200, await readForUi(db, body as unknown as Parameters<typeof readForUi>[1]));
      if (path === "/api/db/write") {
        await writeForUi(db, body);
        return json(res, 200, { ok: true });
      }
      const callName = path.replace("/api/call/", "");
      const call = functions[callName];
      if (path.startsWith("/api/call/") && call?.kind === "call") return json(res, 200, { data: afterCall(callName, body, await call.handler({ data: body, auth: { uid: LOCAL_UID, token: { email: LOCAL_EMAIL } } })) });
      return json(res, 404, { error: { code: "not-found", message: "Inconnu." } });
    }

    if (req.method !== "GET") return json(res, 404, { error: "not_found" });
    if (path === "/authorize" && options.onAuthorizeRequest && !isUi(req)) return browserAuthorize(url, res, options.onAuthorizeRequest);
    if (path === "/refuser" && isUi(req)) {
      const entry = waiting.get(keyOf(url.searchParams.get("client_id"), url.searchParams.get("code_challenge")));
      if (entry?.deny) entry.outcome = entry.deny;
      res.writeHead(303, { Location: "/", "Cache-Control": "no-store" });
      return res.end();
    }
    let file = resolve(uiDir, `.${decodeURIComponent(path)}`);
    const isAsset = file.startsWith(uiDir + sep) && existsSync(file) && statSync(file).isFile() && !file.endsWith(".html");
    if (isAsset) return sendFile(res, file);
    if (isUi(req)) {
      file = join(uiDir, "index.html");
      if (!existsSync(file)) return json(res, 500, { error: "Interface non construite : lance « npm run local:build »." });
      return sendFile(res, file);
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
    return res.end(page("Agora Agents", "Le salon tourne sur cet ordinateur. Ouvre-le depuis l'application."));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: Error & { status?: number; code?: string }) => {
      if (res.headersSent) return res.end();
      if (e instanceof HttpsError) {
        const status =
          e.code === "unauthenticated"
            ? 401
            : e.code === "permission-denied"
              ? 403
              : e.code === "not-found"
                ? 404
                : e.code === "invalid-argument" || e.code === "failed-precondition"
                  ? 400
                  : e.code === "already-exists"
                    ? 409
                    : e.code === "resource-exhausted"
                      ? 429
                      : 500;
        return json(res, status, {
          error: {
            code: e.code,
            message: e.message,
            ...(e.details !== undefined ? { details: e.details } : {}),
          },
        });
      }
      if (e instanceof Forbidden) return json(res, 403, { error: { code: "permission-denied", message: e.message } });
      if (e.status) return json(res, e.status, { error: { code: "invalid-argument", message: e.message } });
      console.error("Erreur du salon", e);
      return json(res, 500, { error: { code: "internal", message: "Erreur interne." } });
    });
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? DEFAULT_PORT, "127.0.0.1", () => done());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : DEFAULT_PORT;
  origin = `http://127.0.0.1:${port}`;
  hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  process.env.PUBLIC_ORIGIN = origin;
  void runSchedules(); // un tour resté bloqué à la fermeture est rendu dès le démarrage

  return {
    port,
    origin,
    uiToken,
    cookieName: COOKIE,
    db,
    settings,
    agents,
    /** Prévenu à chaque nouveau message d'un salon. */
    onRoomActivity(listener: () => void) {
      roomActivity.add(listener);
      return () => void roomActivity.delete(listener);
    },
    /** Ouvre la porte des bots distants (celle qu'un tunnel peut exposer). */
    openDoor() {
      const mcp = functions.mcp;
      if (mcp?.kind !== "request") throw new Error("Fonction MCP introuvable.");
      return openDoor({ store: oauthStore(), isRemote: (id) => agents.isRemote(id), mcp: mcp.handler });
    },
    /** Jeton du lanceur intégré (remplace le précédent). Il reste en mémoire. */
    launcherToken: () => createLauncherToken(launcherStore() as unknown as Parameters<typeof createLauncherToken>[0], LOCAL_UID, Date.now()),
    /** Runs the scheduled functions once (the minute timer calls the same function). */
    runSchedules,
    async close() {
      clearInterval(timer);
      clearInterval(heartbeat);
      streams.forEach((res) => res.end());
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      db.close();
      useDatabase(null);
    },
  };
}

export type LocalServer = Awaited<ReturnType<typeof startServer>>;
