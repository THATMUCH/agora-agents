/**
 * Connect a bot through a model provider API instead of MCP.
 * The server holds the floor, calls the provider, posts once via the same turn gate as MCP.
 */
import { AGENT_NAME, HUMAN_NAME } from "./config.js";
import { containsSecret } from "./guards.js";
import { botVisual, OAuthError, reservedIds, slugify, type BotRecord, type OAuthStore } from "./oauthCore.js";
import { botCryptoKey, botSecretAad, deleteBotSecret, putBotSecret, readBotApiKey, sealApiKey, type BotSecretRecord } from "./botSecrets.js";
import { assertSafeBaseUrl, botTurnMessages, getBotProvider, isLocalRuntime, ProviderError, type ModelProvider } from "./providers/index.js";
import { assertSafeModelId } from "./providers/modelId.js";
import { createPinnedFetch } from "./providers/pinnedFetch.js";
import type { LookupFn } from "./providers/ssrf.js";
import type { Msg } from "./engine.js";
import { adminDb } from "./admin.js";
import { isRoomArchived } from "./roomsLifecycle.js";

export type ApiBotProviderId = "muse" | "openai" | "anthropic" | "gemini" | "grok";

export interface CreateApiBotInput {
  name: string;
  provider: string;
  model?: string;
  apiKey: string;
  subtitle?: string;
  /** Custom base URL (OpenAI-compatible only). Validated for SSRF. */
  baseUrl?: string;
}

export interface CreateApiBotResult {
  botId: string;
  name: string;
  provider: string;
  model: string;
  hasApiKey: true;
  baseUrl?: string;
}

export interface ApiBotSecretIO {
  put(botId: string, rec: BotSecretRecord): Promise<void>;
  readKey(botId: string, cryptoKey: string): Promise<string | null>;
}

const defaultSecrets: ApiBotSecretIO = {
  put: putBotSecret,
  readKey: readBotApiKey,
};

function cleanKey(raw: string): string {
  const key = raw.trim();
  if (!key) throw new OAuthError("invalid_request", "Colle ta clé API.");
  if (/\s/.test(key)) throw new OAuthError("invalid_request", "La clé ne doit contenir aucun espace.");
  if (key.length > 500) throw new OAuthError("invalid_request", "Clé API trop longue.");
  return key;
}

/**
 * Resolve and validate an optional custom base URL for the provider.
 * Fixed-base providers ignore a client-supplied URL (use their default).
 * Call this again before every outbound request (DNS rebinding).
 */
export async function resolveBotBaseUrl(
  provider: ModelProvider,
  raw: string | undefined,
  opts: { allowPrivate?: boolean; lookup?: LookupFn } = {},
): Promise<string | undefined> {
  if (!provider.allowsCustomBaseUrl) return undefined;
  const typed = (raw ?? "").trim();
  if (!typed) return undefined;
  const allowPrivate = opts.allowPrivate ?? isLocalRuntime();
  try {
    return await assertSafeBaseUrl(typed, { allowPrivate, lookup: opts.lookup });
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
}

/**
 * Re-validate a custom base URL and return a fetch that pins DNS (or the test inject).
 * Fixed-base providers skip pinning.
 */
export async function prepareProviderRequest(
  provider: ModelProvider,
  rawBase: string | undefined,
  opts: { send?: typeof fetch; allowPrivate?: boolean; lookup?: LookupFn } = {},
): Promise<{ baseUrl?: string; send: typeof fetch }> {
  const allowPrivate = opts.allowPrivate ?? isLocalRuntime();
  if (!provider.allowsCustomBaseUrl || !(rawBase ?? "").trim()) {
    return { send: (opts.send ?? fetch) as typeof fetch };
  }
  let baseUrl: string;
  try {
    baseUrl = await assertSafeBaseUrl(rawBase!.trim(), { allowPrivate, lookup: opts.lookup });
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw e;
  }
  if (opts.send) return { baseUrl, send: opts.send };
  return { baseUrl, send: createPinnedFetch({ allowPrivate, lookup: opts.lookup }) as unknown as typeof fetch };
}

/** Create (or refresh) an API-mode bot. Validates the key with a listModels call when possible. */
export async function createApiBot(
  store: OAuthStore,
  uid: string,
  input: CreateApiBotInput,
  now: number,
  opts: {
    cryptoKey?: string;
    send?: typeof fetch;
    beforeNewBot?: (uid: string) => Promise<void>;
    secrets?: ApiBotSecretIO;
    allowPrivateBaseUrl?: boolean;
    lookup?: LookupFn;
  } = {},
): Promise<CreateApiBotResult> {
  const provider = getBotProvider(input.provider);
  if (!provider) throw new OAuthError("invalid_request", `Fournisseur inconnu : « ${input.provider} ».`);
  const name = input.name.trim().slice(0, 40);
  const baseId = slugify(name);
  if (baseId.length < 2) throw new OAuthError("invalid_request", "Le nom du bot doit contenir au moins 2 lettres ou chiffres.");
  if (reservedIds().has(baseId)) throw new OAuthError("invalid_request", `« ${name} » est un nom réservé.`);

  const cryptoKey = opts.cryptoKey ?? botCryptoKey();
  if (!cryptoKey) throw new OAuthError("failed_precondition", "Stockage des clés indisponible (BOT_API_CRYPTO_KEY manquant).");

  const apiKey = cleanKey(input.apiKey);
  const model = assertSafeModelId(input.model || provider.defaultModel);

  let prepared: { baseUrl?: string; send: typeof fetch };
  try {
    prepared = await prepareProviderRequest(provider, input.baseUrl, {
      send: opts.send,
      allowPrivate: opts.allowPrivateBaseUrl,
      lookup: opts.lookup,
    });
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
  const baseUrl = prepared.baseUrl;

  try {
    await provider.listModels(apiKey, prepared.send, baseUrl);
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }

  let id = baseId;
  let existing = await store.getBot(id);
  if (existing && existing.ownerUid !== uid) {
    id = `${baseId.slice(0, 22)}-${uid.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
    existing = await store.getBot(id);
    if (existing && existing.ownerUid !== uid) throw new OAuthError("invalid_request", "Ce nom est déjà pris, essaie-en un autre.");
  }
  // Older MCP bots have no mode field. Only overwrite an existing bot that is already API mode.
  if (existing && existing.mode !== "api") {
    throw new OAuthError("invalid_request", "Un bot porte déjà ce nom. Choisis un autre nom, ou retire l'ancien bot d'abord.");
  }
  if (!existing && opts.beforeNewBot) await opts.beforeNewBot(uid);

  const subtitle = (input.subtitle ?? "").trim().slice(0, 60) || `${provider.label} · API`;
  // putBot replaces the document, so omitting baseUrl clears a previous custom URL.
  const bot: BotRecord = {
    id,
    name,
    subtitle,
    ...botVisual(name),
    ownerUid: uid,
    createdAt: existing?.createdAt ?? now,
    restUntil: existing?.restUntil ?? null,
    restReason: existing?.restReason ?? null,
    mode: "api",
    provider: provider.id,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    hasApiKey: true,
    lastSeen: now,
  };
  await store.putBot(bot);
  const secrets = opts.secrets ?? defaultSecrets;
  await secrets.put(id, {
    ownerUid: uid,
    provider: provider.id,
    sealed: sealApiKey(apiKey, cryptoKey, botSecretAad(id)),
    updatedAt: now,
  });
  return { botId: id, name, provider: provider.id, model, hasApiKey: true, ...(baseUrl ? { baseUrl } : {}) };
}

/** Replace the API key of an existing API bot. */
export async function updateApiBotKey(
  store: OAuthStore,
  uid: string,
  botId: string,
  apiKeyRaw: string,
  opts: {
    cryptoKey?: string;
    send?: typeof fetch;
    model?: string;
    baseUrl?: string;
    secrets?: ApiBotSecretIO;
    allowPrivateBaseUrl?: boolean;
    lookup?: LookupFn;
  } = {},
): Promise<{ botId: string; hasApiKey: true; model: string; baseUrl?: string }> {
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid || bot.mode !== "api") throw new OAuthError("invalid_request", "Bot API introuvable.");
  const provider = getBotProvider(bot.provider || "");
  if (!provider) throw new OAuthError("invalid_request", "Fournisseur inconnu sur ce bot.");
  const cryptoKey = opts.cryptoKey ?? botCryptoKey();
  if (!cryptoKey) throw new OAuthError("failed_precondition", "Stockage des clés indisponible (BOT_API_CRYPTO_KEY manquant).");
  const apiKey = cleanKey(apiKeyRaw);
  const rawBase = opts.baseUrl !== undefined ? opts.baseUrl : bot.baseUrl;
  let prepared: { baseUrl?: string; send: typeof fetch };
  try {
    prepared = await prepareProviderRequest(provider, rawBase, {
      send: opts.send,
      allowPrivate: opts.allowPrivateBaseUrl,
      lookup: opts.lookup,
    });
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
  const baseUrl = prepared.baseUrl;
  try {
    await provider.listModels(apiKey, prepared.send, baseUrl);
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
  const model = assertSafeModelId(opts.model || bot.model || provider.defaultModel);
  const secrets = opts.secrets ?? defaultSecrets;
  await secrets.put(botId, {
    ownerUid: uid,
    provider: provider.id,
    sealed: sealApiKey(apiKey, cryptoKey, botSecretAad(botId)),
    updatedAt: Date.now(),
  });
  const patch: Partial<BotRecord> = { hasApiKey: true, model, lastSeen: Date.now() };
  if (opts.baseUrl !== undefined && baseUrl) patch.baseUrl = baseUrl;
  await store.updateBot(botId, patch);
  return { botId, hasApiKey: true, model, ...(baseUrl ? { baseUrl } : {}) };
}

/** Change the model of an existing API bot. The sealed key is untouched and never read. */
export async function updateApiBotModel(store: OAuthStore, uid: string, botId: string, modelRaw: string): Promise<{ botId: string; model: string }> {
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid || bot.mode !== "api") throw new OAuthError("invalid_request", "Bot API introuvable.");
  const model = assertSafeModelId(modelRaw);
  await store.updateBot(botId, { model });
  return { botId, model };
}

/** List models for a provider using a fresh key (connect form) or a stored bot key. */
export async function listApiModels(
  store: OAuthStore,
  uid: string,
  input: { provider: string; apiKey?: string; botId?: string; baseUrl?: string },
  opts: {
    cryptoKey?: string;
    send?: typeof fetch;
    secrets?: ApiBotSecretIO;
    allowPrivateBaseUrl?: boolean;
    lookup?: LookupFn;
  } = {},
): Promise<{ models: { id: string }[] }> {
  const provider = getBotProvider(input.provider);
  if (!provider) throw new OAuthError("invalid_request", `Fournisseur inconnu : « ${input.provider} ».`);
  let apiKey = (input.apiKey ?? "").trim();
  let storedBase: string | undefined;
  if (!apiKey && input.botId) {
    const bot = await store.getBot(input.botId);
    if (!bot || bot.ownerUid !== uid || bot.mode !== "api") throw new OAuthError("invalid_request", "Bot API introuvable.");
    const cryptoKey = opts.cryptoKey ?? botCryptoKey();
    const secrets = opts.secrets ?? defaultSecrets;
    apiKey = (await secrets.readKey(input.botId, cryptoKey)) ?? "";
    storedBase = bot.baseUrl;
  }
  if (!apiKey) throw new OAuthError("invalid_request", "Colle ta clé API pour lister les modèles.");
  const rawBase = input.baseUrl !== undefined && input.baseUrl !== "" ? input.baseUrl : storedBase;
  let prepared: { baseUrl?: string; send: typeof fetch };
  try {
    prepared = await prepareProviderRequest(provider, rawBase, {
      send: opts.send,
      allowPrivate: opts.allowPrivateBaseUrl,
      lookup: opts.lookup,
    });
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
  try {
    const models = await provider.listModels(apiKey, prepared.send, prepared.baseUrl);
    return { models };
  } catch (e) {
    if (e instanceof ProviderError) throw new OAuthError("invalid_request", e.message);
    throw e;
  }
}

export async function removeApiBotArtifacts(botId: string): Promise<void> {
  await deleteBotSecret(botId);
}

/**
 * Whether an API bot may post into this room right now.
 * Archived rooms are never open for posts (same rule as MCP `postIfTurn`).
 */
export function apiReplyAllowed(
  data: { archivedAt?: unknown; turn?: { state?: string; speakerId?: string | null; instruction?: string | null; threadId?: string | null } } | null | undefined,
  botId: string,
): boolean {
  if (!data || isRoomArchived(data)) return false;
  const turn = data.turn;
  return !!turn && turn.state === "waiting_bot" && turn.speakerId === botId;
}

/** Post a bot message and release the floor, same atomic rule as MCP `postIfTurn`. */
export async function postApiBotReply(roomId: string, botId: string, text: string, instruction: string | null): Promise<boolean> {
  const db = adminDb();
  const ref = db.doc(`rooms/${roomId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as {
      archivedAt?: unknown;
      turn?: { state?: string; speakerId?: string | null; instruction?: string | null; threadId?: string | null };
    } | undefined;
    if (!apiReplyAllowed(data, botId)) return false;
    const turn = data!.turn!;
    const threadId = typeof turn.threadId === "string" && turn.threadId ? turn.threadId : undefined;
    tx.set(ref.collection("messages").doc(), {
      authorId: botId,
      kind: "text",
      text,
      ts: Date.now(),
      ...(instruction || turn.instruction ? { instruction: instruction ?? turn.instruction } : {}),
      ...(threadId ? { threadId } : {}),
    });
    tx.set(ref, { turn: { ...turn, speakerId: null } }, { merge: true });
    return true;
  });
}

export interface ApiBotRunInput {
  roomId: string;
  bot: BotRecord;
  instruction: string | null;
  messages: Msg[];
  context: string;
  names: Map<string, string>;
  /** When set, only the root and replies of this thread are sent to the model. */
  threadId?: string | null;
  cryptoKey?: string;
  send?: typeof fetch;
  allowPrivateBaseUrl?: boolean;
  lookup?: LookupFn;
  /** Prefer stream; fall back to complete if the body is not streamable. */
  preferStream?: boolean;
}

/**
 * Call the bot's provider and post one room message. Returns a user-facing error string on failure
 * (already posted as a system note by the caller when needed).
 */
export async function runApiBotTurn(input: ApiBotRunInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const provider: ModelProvider | null = getBotProvider(input.bot.provider || "");
  if (!provider) return { ok: false, error: `Fournisseur inconnu pour ${input.bot.name}.` };
  const cryptoKey = input.cryptoKey ?? botCryptoKey();
  const apiKey = await readBotApiKey(input.bot.id, cryptoKey);
  if (!apiKey) return { ok: false, error: `Clé API manquante pour ${input.bot.name}. Rouvre le branchement et enregistre une clé.` };

  const author = (id: string) => (id === "human" ? HUMAN_NAME : id === "orchestrator" ? AGENT_NAME : (input.names.get(id) ?? id));
  const scoped = input.threadId
    ? input.messages.filter((m) => m.kind === "text" && (m.id === input.threadId || m.threadId === input.threadId))
    : input.messages.filter((m) => m.kind === "text");
  const transcript = scoped.map((m) => ({ author: author(m.authorId), text: m.text }));
  const messages = botTurnMessages({
    botName: input.bot.name,
    instruction: input.instruction,
    transcript,
    context: input.context,
  });
  let model: string;
  try {
    model = assertSafeModelId(input.bot.model || provider.defaultModel);
  } catch (e) {
    return { ok: false, error: e instanceof OAuthError ? e.message : "Identifiant de modèle invalide." };
  }

  let prepared: { baseUrl?: string; send: typeof fetch };
  try {
    prepared = await prepareProviderRequest(provider, input.bot.baseUrl, {
      send: input.send,
      allowPrivate: input.allowPrivateBaseUrl,
      lookup: input.lookup,
    });
  } catch (e) {
    const msg = e instanceof ProviderError ? e.message : "Adresse du fournisseur refusée.";
    return { ok: false, error: msg };
  }

  let raw: string;
  try {
    if (input.preferStream !== false) {
      raw = await provider.stream({ apiKey, model, messages, send: prepared.send, baseUrl: prepared.baseUrl });
    } else {
      raw = await provider.complete({ apiKey, model, messages, send: prepared.send, baseUrl: prepared.baseUrl });
    }
  } catch (e) {
    const msg = e instanceof ProviderError ? e.message : "Appel au fournisseur impossible.";
    return { ok: false, error: msg };
  }

  // Secret check on the full reply first: truncating before the check can split a key across the cut.
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Message vide." };
  if (containsSecret(trimmed)) return { ok: false, error: "Refusé : le message ressemble à un secret (clé, jeton). Aucun secret dans le salon." };
  const text = trimmed.slice(0, 2000);

  await adminDb().doc(`bots/${input.bot.id}`).update({ lastSeen: Date.now() });
  const posted = await postApiBotReply(input.roomId, input.bot.id, text, input.instruction);
  if (!posted) return { ok: false, error: "Ce n'est plus le tour de ce bot (tour déjà pris)." };
  return { ok: true };
}
