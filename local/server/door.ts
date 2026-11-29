/**
 * La porte des bots distants : un second serveur, le seul qu'un tunnel expose à Internet. Il ne sait faire qu'une chose,
 * recevoir les appels MCP (POST /mcp) d'un bot préparé comme « distant », identifié par son jeton dans l'en-tête.
 * Ni interface, ni réglages, ni inscription, ni autorisation, ni lanceur : tout le reste répond « introuvable ».
 */
import { createServer } from "node:http";
import { authenticate, extractToken, type OAuthStore } from "../../functions/src/oauthCore.js";
import { adapt, json, readBody } from "./http.js";

const MAX_BODY = 200_000;
const MAX_AT_ONCE = 32;

export interface DoorOptions {
  store: OAuthStore;
  isRemote: (botId: string) => Promise<boolean>;
  mcp: (req: unknown, res: unknown) => Promise<void>;
}

export async function openDoor({ store, isRemote, mcp }: DoorOptions) {
  let busy = 0;
  const server = createServer((req, res) => {
    void (async () => {
      if (req.url !== "/mcp") return json(res, 404, { error: "not_found" });
      // Protocole MCP : un serveur sans flux d'événements répond « méthode non autorisée », pas « introuvable ».
      if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return json(res, 405, { error: "method_not_allowed" });
      }
      // Un navigateur annonce son origine : aucun site web n'a rien à faire ici.
      if (req.headers.origin) return json(res, 403, { error: "forbidden" });
      // Le jeton n'est accepté que dans l'en-tête : une adresse finit dans les journaux du tunnel.
      const token = extractToken(req.headers.authorization, "");
      const bot = await authenticate(store, token, Date.now());
      if (!bot || !(await isRemote(bot.id))) return json(res, 401, { error: "unauthorized" });
      if (busy >= MAX_AT_ONCE) return json(res, 429, { error: "busy" });
      busy++;
      res.once("close", () => busy--);
      const body = await readBody(req, MAX_BODY);
      // Réponses en JSON simple : les tunnels gratuits ne transmettent pas les flux d'événements.
      await mcp(...adapt(req, res, "/mcp", body, { jsonOnly: true }));
    })().catch((e: Error & { status?: number }) => {
      if (res.headersSent) return res.end();
      if (!e.status) console.error("Porte des bots distants", e);
      json(res, e.status ?? 500, { error: e.status ? "invalid_request" : "server_error" });
    });
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => done());
  });
  const address = server.address();
  return {
    port: typeof address === "object" && address ? address.port : 0,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

export type Door = Awaited<ReturnType<typeof openDoor>>;
