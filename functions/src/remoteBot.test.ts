import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer, type RoomGateway } from "./mcpServer.js";
import {
  ACCESS_TTL_MS,
  approve,
  authenticate,
  checkAuthorize,
  exchange,
  pkceChallenge,
  registerClient,
  type AuthorizeParams,
  type BotRecord,
  type CodeRecord,
  type OAuthClient,
  type OAuthStore,
  type TokenRecord,
} from "./oauthCore.js";

/**
 * Bout en bout « bot distant sans navigateur » (cas Atlas sur VM) : le propriétaire approuve dans le salon,
 * copie le code affiché par la page « Bot autorisé », le donne à son bot, et le bot — en requêtes brutes,
 * sans jamais suivre la redirection locale — échange code + vérificateur PKCE contre un jeton longue durée,
 * puis parle MCP (initialize + tools/list). Le transport HTTP et Firestore sont les seuls doubles :
 * OAuth, l'authentification du jeton et le serveur MCP sont les vrais.
 */

const NOW = 1_700_000_000_000;
const VERIFIER = "v".repeat(50);
/** Adresse de retour déclarée par le bot distant : boucle locale de SA machine, injoignable depuis le navigateur de Admin. */
const REDIRECT = "http://127.0.0.1:8765/callback";

function memStore(): OAuthStore {
  const clients = new Map<string, OAuthClient>();
  const codes = new Map<string, CodeRecord>();
  const tokens = new Map<string, TokenRecord>();
  const bots = new Map<string, BotRecord>();
  return {
    async putClient(c) { clients.set(c.clientId, c); },
    async getClient(id) { return clients.get(id) ?? null; },
    async putCode(h, r) { codes.set(h, r); },
    async takeCode(h) { const r = codes.get(h) ?? null; codes.delete(h); return r; },
    async putToken(h, r) { tokens.set(h, r); },
    async getToken(h) { return tokens.get(h) ?? null; },
    async getBot(id) { return bots.get(id) ?? null; },
    async putBot(b) { bots.set(b.id, b); },
    async updateBot(id, patch) { const cur = bots.get(id); if (cur) bots.set(id, { ...cur, ...patch }); },
    async listBots(uid) { return [...bots.values()].filter((b) => b.ownerUid === uid); },
    async deleteBot(id) { bots.delete(id); for (const [h, t] of tokens) if (t.botId === id) tokens.delete(h); },
  };
}

const gateway: RoomGateway = {
  async getTurn() { return null; },
  async recent() { return [{ authorId: "human", text: "Bienvenue dans le salon.", ts: 1 }]; },
  async getMessage() { return null; },
  async facts() { return []; },
  async skills() { return []; },
  async context() { return null; },
  async rules() { return []; },
  async postIfTurn() { return false; },
  async addFact() {},
  async botNames() { return { atlas: "Atlas" }; },
  async setActivity() {},
  async touch() {},
  async getRest() { return null; },
  async setRest() {},
  async readShared() { return null; },
  async mutateShared(_room, change) { return change({ note: "", noteVersion: 0, noteUpdatedAt: 0, noteUpdatedBy: "", active: [], log: [], logVersion: 0 }); },
  async takeSteers() { return []; },
};

test("bot distant : code copié + vérificateur PKCE → jeton longue durée → initialize + tools/list", async () => {
  const store = memStore();

  // 1. Le bot s'enregistre (découverte et inscription dynamique : déjà couvertes ailleurs, ici en une étape).
  const reg = await registerClient(store, { client_name: "Atlas (VM distante)", redirect_uris: [REDIRECT] }, NOW);
  const params: AuthorizeParams = {
    clientId: reg.client_id,
    redirectUri: REDIRECT,
    state: "etat-distant",
    codeChallenge: pkceChallenge(VERIFIER),
    codeChallengeMethod: "S256",
    responseType: "code",
  };
  await checkAuthorize(store, params);

  // 2. Le propriétaire approuve dans le salon. L'adresse de retour est locale : c'est le cas où la page
  //    « Bot autorisé » affiche le code à copier au lieu de rediriger dans le vide.
  const { redirectUrl, bot } = await approve(store, { uid: "u1", params, botName: "Atlas", subtitle: "Meta · Muse" }, NOW);
  const back = new URL(redirectUrl);
  assert.equal(back.hostname, "127.0.0.1");
  assert.equal(back.searchParams.get("state"), "etat-distant");
  const copiedCode = back.searchParams.get("code");
  assert.ok(copiedCode, "le code à copier doit être présent dans l'adresse de retour");

  // 3. Le code copié seul ne suffit pas : un mauvais vérificateur est refusé, et cette tentative
  //    consomme le code (un code ne survit à aucun échange, réussi ou non). Le propriétaire ré-approuve.
  await assert.rejects(
    exchange(store, { grant_type: "authorization_code", code: copiedCode, code_verifier: "x".repeat(50), redirect_uri: REDIRECT, client_id: reg.client_id }, NOW + 500),
    /PKCE/,
  );
  await assert.rejects(
    exchange(store, { grant_type: "authorization_code", code: copiedCode, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: reg.client_id }, NOW + 600),
    /inconnu|déjà utilisé/,
  );
  const second = await approve(store, { uid: "u1", params, botName: "Atlas", subtitle: "Meta · Muse" }, NOW + 700);
  const freshCode = new URL(second.redirectUrl).searchParams.get("code")!;
  // ...avec le bon vérificateur, le bot obtient un jeton d'accès longue durée et un renouvellement.
  const tokens = (await exchange(store, { grant_type: "authorization_code", code: freshCode, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: reg.client_id }, NOW + 1000)) as Record<string, string | number>;
  assert.equal(tokens.expires_in, ACCESS_TTL_MS / 1000);
  assert.match(String(tokens.access_token), /^sab_[0-9a-f]{48}$/);
  assert.match(String(tokens.refresh_token), /^sar_/);

  // Le code qui a servi ne ressert pas : usage unique, même avec le bon vérificateur.
  await assert.rejects(
    exchange(store, { grant_type: "authorization_code", code: freshCode, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: reg.client_id }, NOW + 1500),
    /déjà utilisé|inconnu/,
  );

  // 4. Le jeton identifie le bot (ce que fait mcpHttp avant buildMcpServer), puis le vrai serveur MCP
  //    répond à initialize (à la connexion du client) et à tools/list.
  const identity = await authenticate(store, String(tokens.access_token), NOW + 2000);
  assert.deepEqual(identity, { id: bot.id, name: "Atlas", ownerUid: "u1" });

  const server = buildMcpServer({ id: identity!.id, name: identity!.name }, { gateway, sleep: async () => {}, now: () => NOW });
  const client = new Client({ name: "atlas-distant", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]); // connect() effectue la poignée de main initialize
  assert.ok(client.getServerVersion()?.name, "initialize doit renvoyer l'identité du serveur MCP");

  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["ask_human", "cancel_my_requests", "next_turn", "pending_items", "post", "read_room", "read_shared", "request_approval", "set_rest", "set_status", "work_done", "work_note", "work_start", "write_memory", "write_shared"]);

  const room = (await client.callTool({ name: "read_room", arguments: {} })) as { content: { text: string }[]; isError?: boolean };
  assert.equal(room.isError ?? false, false);
  assert.match(room.content[0].text, /Bienvenue/);

  await client.close();
  await server.close();
});
