import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { onRequest } from "firebase-functions/v2/https";
import { firestoreGateway } from "./firestoreGateway.js";
import { buildMcpServer } from "./mcpServer.js";
import type { CommandPort } from "./commandPort.js";
import { authenticate, extractToken } from "./oauthCore.js";
import { oauthStore } from "./oauthFirestore.js";
import { publicOrigin } from "./oauthHttp.js";
import { adminDb } from "./admin.js";
import { bridgePendingHook, PendingBoard } from "./pending/board.js";
import { docStore, type DbLike } from "./pending/store.js";
import { commandFeatureEnabled } from "./terminalSecurity.js";

/** True only for the local desktop process; never throws (a cloud misconfig must not break MCP). */
function localCommandsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGORA_LOCAL === "1" && !env.K_SERVICE && !env.FUNCTION_TARGET;
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

/**
 * Point d'entrée MCP (Streamable HTTP, sans état) pour les bots personnels.
 * Adresse à donner au bot : https://<site>/mcp — il ouvre alors la page de connexion tout seul (OAuth).
 * Pour un client sans OAuth : https://<site>/mcp/<jeton> (lien généré depuis l'interface).
 * Le jeton identifie le bot ; rien d'autre n'est cru de l'appelant.
 */
export const mcp = onRequest(
  { region: "europe-west1", invoker: "public", cors: true, maxInstances: 5, timeoutSeconds: 60 },
  async (req, res) => {
    let bot = null;
    const token = extractToken(req.get("authorization"), req.path);
    // Diagnostic sans secret : l'en-tête est-il arrivé, et le jeton a-t-il la bonne forme ?
    console.log("mcp appel", { method: req.method, path: req.path.replace(/sab_[0-9a-f]+/, "sab_…"), enTeteAuthorization: !!req.get("authorization"), jetonRecu: !!token });
    try {
      bot = await authenticate(oauthStore(), token, Date.now());
    } catch (e) {
      console.error("MCP auth error", e);
    }
    // Diagnostic sans secret : quel bot (ou aucun) vient d'être reconnu.
    console.log("mcp auth", { botId: bot?.id ?? null, reconnu: !!bot, jetonRecu: !!token });
    if (!bot) {
      // Ce en-tête déclenche la connexion automatique chez les clients MCP compatibles.
      res
        .status(401)
        .set("WWW-Authenticate", `Bearer resource_metadata="${publicOrigin()}/.well-known/oauth-protected-resource"`)
        .json(jsonRpcError(-32001, "Connexion requise."));
      return;
    }
    if (req.method !== "POST") {
      res.status(405).set("Allow", "POST").json(jsonRpcError(-32000, "Méthode non autorisée : utilise POST."));
      return;
    }

    const pending = new PendingBoard(docStore(adminDb() as unknown as DbLike), bridgePendingHook);
    // Commands port: only the local desktop process may attach it (localDesktop + AGORA_LOCAL).
    // Cloud Firebase, remote MCP HTTP, and headless local never set both; forged headers cannot.
    const localReq = req as { commands?: CommandPort; localDesktop?: boolean };
    const localDesktop = localCommandsAllowed() && localReq.localDesktop === true;
    const port = localDesktop ? localReq.commands : undefined;
    const featureEnabled = commandFeatureEnabled({
      runtime: localDesktop ? "local" : "cloud",
      hasPanel: localDesktop && !!port,
      commandsPortAttached: !!port,
    });
    const commands = featureEnabled && port && (await port.isEnabled(bot.id)) ? port : undefined;
    const server = buildMcpServer(bot, {
      gateway: firestoreGateway({ uid: bot.ownerUid, botId: bot.id }),
      pending,
      commands,
      commandFeatureEnabled: featureEnabled,
    });
    // `jsonOnly` (version locale, bots passant par un tunnel) : réponse JSON simple plutôt qu'un flux d'événements.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: (req as { jsonOnly?: boolean }).jsonOnly === true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error("MCP error", e);
      if (!res.headersSent) res.status(500).json(jsonRpcError(-32603, "Erreur interne."));
    }
  },
);
