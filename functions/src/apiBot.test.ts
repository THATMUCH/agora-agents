import assert from "node:assert/strict";
import { test } from "node:test";
import { apiReplyAllowed, createApiBot, listApiModels, updateApiBotModel, type ApiBotSecretIO } from "./apiBot.js";
import { botSecretAad, openApiKey, type BotSecretRecord } from "./botSecrets.js";
import type { BotRecord, OAuthStore } from "./oauthCore.js";

const CRYPTO = "c".repeat(64);
const KEY = "LLM_1607358788850350_nx9testsecretLJY";

function memStore() {
  const bots = new Map<string, BotRecord>();
  const store: OAuthStore = {
    async putClient() {},
    async getClient() {
      return null;
    },
    async putCode() {},
    async takeCode() {
      return null;
    },
    async putToken() {},
    async getToken() {
      return null;
    },
    async getBot(id) {
      return bots.get(id) ?? null;
    },
    async putBot(bot) {
      bots.set(bot.id, bot);
    },
    async updateBot(id, patch) {
      const cur = bots.get(id);
      if (cur) bots.set(id, { ...cur, ...patch });
    },
    async listBots(uid) {
      return [...bots.values()].filter((b) => b.ownerUid === uid);
    },
    async deleteBot(id) {
      bots.delete(id);
    },
  };
  return { store, bots };
}

function memSecrets(): ApiBotSecretIO & { sealed: Map<string, BotSecretRecord> } {
  const sealed = new Map<string, BotSecretRecord>();
  return {
    sealed,
    async put(botId, rec) {
      sealed.set(botId, rec);
    },
    async readKey(botId, cryptoKey) {
      const rec = sealed.get(botId);
      return rec ? openApiKey(rec.sealed, cryptoKey, botSecretAad(botId)) : null;
    },
  };
}

function okSend(): typeof fetch {
  return (async () => new Response(JSON.stringify({ data: [{ id: "muse-spark-1.3" }] }), { status: 200 })) as typeof fetch;
}

test("createApiBot validates the key, stores a sealed secret, and never keeps the plaintext on the bot", async () => {
  const { store, bots } = memStore();
  const secrets = memSecrets();
  const calls: string[] = [];
  const send = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ data: [{ id: "muse-spark-1.3" }] }), { status: 200 });
  }) as typeof fetch;

  const result = await createApiBot(
    store,
    "uid1",
    { name: "Spark", provider: "muse", apiKey: KEY, model: "muse-spark-1.3" },
    1_000,
    { cryptoKey: CRYPTO, send, secrets, beforeNewBot: async () => {} },
  );

  assert.equal(result.botId, "spark");
  assert.equal(result.hasApiKey, true);
  assert.ok(!JSON.stringify(result).includes(KEY));
  assert.ok(calls.some((u) => u.endsWith("/models")));

  const bot = bots.get("spark")!;
  assert.equal(bot.mode, "api");
  assert.equal(bot.provider, "muse");
  assert.equal(bot.hasApiKey, true);
  assert.ok(!JSON.stringify(bot).includes(KEY));

  const rec = secrets.sealed.get("spark")!;
  assert.ok(rec.sealed);
  assert.ok(!rec.sealed.includes(KEY));
  assert.equal(openApiKey(rec.sealed, CRYPTO, botSecretAad("spark")), KEY);
});

test("createApiBot refuses to overwrite a non-API bot (legacy MCP has no mode)", async () => {
  const { store, bots } = memStore();
  bots.set("spark", {
    id: "spark",
    name: "Spark",
    subtitle: "MCP",
    initials: "SP",
    color: "#000",
    ownerUid: "uid1",
    createdAt: 1,
    restUntil: null,
    restReason: null,
    // no mode — older MCP bots
  });
  await assert.rejects(
    () =>
      createApiBot(store, "uid1", { name: "Spark", provider: "muse", apiKey: KEY }, 2, {
        cryptoKey: CRYPTO,
        send: okSend(),
        secrets: memSecrets(),
      }),
    (e: Error) => /porte déjà ce nom/.test(e.message),
  );
});

test("createApiBot may refresh an existing API bot", async () => {
  const { store, bots } = memStore();
  const secrets = memSecrets();
  await createApiBot(
    store,
    "uid1",
    { name: "Spark", provider: "muse", apiKey: KEY, model: "muse-spark-1.3" },
    1,
    { cryptoKey: CRYPTO, send: okSend(), secrets },
  );
  const again = await createApiBot(
    store,
    "uid1",
    { name: "Spark", provider: "muse", apiKey: KEY, model: "muse-spark-1.3" },
    2,
    { cryptoKey: CRYPTO, send: okSend(), secrets },
  );
  assert.equal(again.botId, "spark");
  assert.equal(bots.get("spark")!.mode, "api");
});

test("listApiModels rejects a bad key with a clear message", async () => {
  const { store } = memStore();
  const send = (async () => new Response("nope", { status: 401 })) as typeof fetch;
  await assert.rejects(
    () => listApiModels(store, "uid1", { provider: "muse", apiKey: KEY }, { cryptoKey: CRYPTO, send }),
    (e: Error) => /Clé API/.test(e.message),
  );
});

test("unknown provider is rejected", async () => {
  const { store } = memStore();
  await assert.rejects(
    () => createApiBot(store, "uid1", { name: "X", provider: "nope", apiKey: KEY }, 1, { cryptoKey: CRYPTO, secrets: memSecrets() }),
    /Fournisseur inconnu/,
  );
});

test("missing crypto key is a clear failed_precondition", async () => {
  const { store } = memStore();
  await assert.rejects(
    () => createApiBot(store, "uid1", { name: "Spark", provider: "muse", apiKey: KEY }, 1, { cryptoKey: "", secrets: memSecrets() }),
    (e: Error & { code?: string }) => e.code === "failed_precondition",
  );
});

test("apiReplyAllowed refuses archived rooms even when the bot still holds the floor", () => {
  const turn = { state: "waiting_bot" as const, speakerId: "spark" };
  assert.equal(apiReplyAllowed({ turn }, "spark"), true);
  assert.equal(apiReplyAllowed({ archivedAt: Date.now(), turn }, "spark"), false);
  assert.equal(apiReplyAllowed({ turn: { state: "waiting_bot", speakerId: "other" } }, "spark"), false);
  assert.equal(apiReplyAllowed(null, "spark"), false);
});

test("openai-compatible createApiBot stores a validated custom base URL", async () => {
  const { store, bots } = memStore();
  const secrets = memSecrets();
  const seen: string[] = [];
  const send = (async (url: string) => {
    seen.push(url);
    return new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), { status: 200 });
  }) as typeof fetch;
  const result = await createApiBot(
    store,
    "uid1",
    {
      name: "Local",
      provider: "openai",
      apiKey: KEY,
      model: "gpt-4o-mini",
      baseUrl: "https://openrouter.ai/api/v1",
    },
    1,
    { cryptoKey: CRYPTO, send, secrets, lookup: async () => ["1.2.3.4"] },
  );
  assert.equal(result.baseUrl, "https://openrouter.ai/api/v1");
  assert.equal(bots.get("local")!.baseUrl, "https://openrouter.ai/api/v1");
  assert.ok(seen.some((u) => u.startsWith("https://openrouter.ai/api/v1/models")));
});

test("createApiBot rejects a private base URL outside local mode", async () => {
  const { store } = memStore();
  await assert.rejects(
    () =>
      createApiBot(
        store,
        "uid1",
        { name: "Local", provider: "openai", apiKey: KEY, baseUrl: "http://127.0.0.1:11434/v1" },
        1,
        { cryptoKey: CRYPTO, secrets: memSecrets(), allowPrivateBaseUrl: false },
      ),
    (e: Error) => /https|privée|locale|private|local/i.test(e.message),
  );
});

test("createApiBot allows loopback base URL in local mode", async () => {
  const { store, bots } = memStore();
  const secrets = memSecrets();
  const send = (async () => new Response(JSON.stringify({ data: [{ id: "llama3" }] }), { status: 200 })) as typeof fetch;
  const result = await createApiBot(
    store,
    "uid1",
    { name: "Ollama", provider: "openai", apiKey: KEY, model: "llama3", baseUrl: "http://127.0.0.1:11434/v1" },
    1,
    { cryptoKey: CRYPTO, send, secrets, allowPrivateBaseUrl: true },
  );
  assert.equal(result.baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(bots.get("ollama")!.baseUrl, "http://127.0.0.1:11434/v1");
});

test("createApiBot rejects an unsafe model id", async () => {
  const { store } = memStore();
  await assert.rejects(
    () =>
      createApiBot(
        store,
        "uid1",
        { name: "Bad", provider: "muse", apiKey: KEY, model: "../x" },
        1,
        { cryptoKey: CRYPTO, secrets: memSecrets(), send: okSend() },
      ),
    /modèle|model/i,
  );
});

test("listApiModels re-checks a stored base URL that now resolves private", async () => {
  const { store } = memStore();
  const secrets = memSecrets();
  await createApiBot(
    store,
    "uid1",
    { name: "Router", provider: "openai", apiKey: KEY, model: "gpt-4o-mini", baseUrl: "https://openrouter.ai/api/v1" },
    1,
    { cryptoKey: CRYPTO, send: okSend(), secrets, lookup: async () => ["1.2.3.4"] },
  );
  await assert.rejects(
    () =>
      listApiModels(
        store,
        "uid1",
        { provider: "openai", botId: "router" },
        { cryptoKey: CRYPTO, secrets, send: okSend(), allowPrivateBaseUrl: false, lookup: async () => ["127.0.0.1"] },
      ),
    (e: Error) => /privée|locale|private|local/i.test(e.message),
  );
});

test("updateApiBotModel changes only the model of the owner's API bot and keeps the sealed key", async () => {
  const { store, bots } = memStore();
  const secrets = memSecrets();
  await createApiBot(store, "uid1", { name: "Spark", provider: "muse", apiKey: KEY, model: "muse-spark-1.3" }, 1_000, { cryptoKey: CRYPTO, send: okSend(), secrets, beforeNewBot: async () => {} });
  const sealedBefore = secrets.sealed.get("spark")!.sealed;
  const result = await updateApiBotModel(store, "uid1", "spark", "muse-ember-1.0");
  assert.deepEqual(result, { botId: "spark", model: "muse-ember-1.0" });
  assert.equal(bots.get("spark")!.model, "muse-ember-1.0");
  assert.equal(secrets.sealed.get("spark")!.sealed, sealedBefore);
  await assert.rejects(() => updateApiBotModel(store, "uid2", "spark", "x-model"), /introuvable/);
  await assert.rejects(() => updateApiBotModel(store, "uid1", "absent", "x-model"), /introuvable/);
  await assert.rejects(() => updateApiBotModel(store, "uid1", "spark", "../etc/passwd"));
  await assert.rejects(() => updateApiBotModel(store, "uid1", "spark", ""));
  assert.equal(bots.get("spark")!.model, "muse-ember-1.0");
});
