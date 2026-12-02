import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertCanAdmit } from "./admission/guard.js";
import { createApiBot, listApiModels, updateApiBotKey, updateApiBotModel } from "./apiBot.js";
import { allowApiBotKeyOp } from "./apiBotRateLimit.js";
import { BOT_API_CRYPTO_KEY } from "./botSecrets.js";
import { OAuthError } from "./oauthCore.js";
import { oauthStore } from "./oauthFirestore.js";
import { BOT_PROVIDER_IDS, getBotProvider } from "./providers/index.js";
import { requireUser } from "./oauthHttp.js";

const REGION = "europe-west1";

/** Callable limits: instance cap strengthens the in-memory rate limit (issue #94). */
const callableOpts = {
  region: REGION,
  secrets: [BOT_API_CRYPTO_KEY],
  invoker: "public" as const,
  cors: true,
  maxInstances: 3,
  // Above PROVIDER_TIMEOUT_MS (75 s) so a slow listModels can finish.
  timeoutSeconds: 90,
};

const s = (v: unknown) => (typeof v === "string" ? v : "");

const fail = (e: unknown): never => {
  if (e instanceof OAuthError) {
    if (e.code === "failed_precondition") throw new HttpsError("failed-precondition", e.message);
    throw new HttpsError("invalid-argument", e.message);
  }
  throw e;
};

const admitNewBot = (uid: string) => assertCanAdmit("bot", uid, Date.now());

const rateLimited = (uid: string): void => {
  if (!allowApiBotKeyOp(uid)) {
    throw new HttpsError("resource-exhausted", "Trop de tentatives. Réessaie dans une minute.");
  }
};

/** Connect a bot through a model provider API. The key is sealed server-side and never returned. */
export const createApiBotCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  rateLimited(uid);
  const d = (request.data ?? {}) as Record<string, unknown>;
  try {
    return await createApiBot(
      oauthStore(),
      uid,
      {
        name: s(d.name),
        provider: s(d.provider) || "muse",
        model: s(d.model) || undefined,
        apiKey: s(d.apiKey),
        subtitle: s(d.subtitle) || undefined,
        baseUrl: s(d.baseUrl) || undefined,
      },
      Date.now(),
      { cryptoKey: BOT_API_CRYPTO_KEY.value(), beforeNewBot: admitNewBot },
    );
  } catch (e) {
    return fail(e);
  }
});

/** Replace the sealed API key (and optional model) of an existing API bot. */
export const updateApiBotKeyCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  rateLimited(uid);
  const d = (request.data ?? {}) as Record<string, unknown>;
  try {
    return await updateApiBotKey(oauthStore(), uid, s(d.botId), s(d.apiKey), {
      cryptoKey: BOT_API_CRYPTO_KEY.value(),
      model: s(d.model) || undefined,
      baseUrl: d.baseUrl !== undefined ? s(d.baseUrl) : undefined,
    });
  } catch (e) {
    return fail(e);
  }
});

/** Change the model of an existing API bot (no key needed: the stored key is not touched). */
export const updateApiBotModelCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const d = (request.data ?? {}) as Record<string, unknown>;
  try {
    return await updateApiBotModel(oauthStore(), uid, s(d.botId), s(d.model));
  } catch (e) {
    return fail(e);
  }
});

/** List models for a provider. Pass a fresh apiKey, or botId to use the stored key (never sent back). */
export const listApiModelsCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  rateLimited(uid);
  const d = (request.data ?? {}) as Record<string, unknown>;
  try {
    return await listApiModels(
      oauthStore(),
      uid,
      {
        provider: s(d.provider) || "muse",
        apiKey: s(d.apiKey) || undefined,
        botId: s(d.botId) || undefined,
        baseUrl: s(d.baseUrl) || undefined,
      },
      { cryptoKey: BOT_API_CRYPTO_KEY.value() },
    );
  } catch (e) {
    return fail(e);
  }
});

/** Public catalog of API providers the connect form can offer (no secrets). */
export const listBotProvidersCall = onCall(
  { region: REGION, invoker: "public" as const, cors: true, maxInstances: 5, timeoutSeconds: 15 },
  async (request) => {
    requireUser(request);
    return {
      providers: BOT_PROVIDER_IDS.map((id) => {
        const p = getBotProvider(id)!;
        return {
          id: p.id,
          label: p.label,
          defaultModel: p.defaultModel,
          defaultBaseUrl: p.defaultBaseUrl,
          allowsCustomBaseUrl: !!p.allowsCustomBaseUrl,
        };
      }),
    };
  },
);
