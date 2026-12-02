import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

const rename = httpsCallable<{ botId: string; name: string; subtitle?: string }, { botId: string; name: string }>(functions, "renameBot");
const remove = httpsCallable<{ botId: string }, { ok: boolean }>(functions, "removeBot");
const rest = httpsCallable<{ botId: string; until: number | null; reason?: string }, { ok: boolean }>(functions, "setBotRest");
const createApi = httpsCallable<
  { name: string; provider: string; model?: string; apiKey: string; subtitle?: string; baseUrl?: string },
  { botId: string; name: string; provider: string; model: string; hasApiKey: true; baseUrl?: string }
>(functions, "createApiBot");
const updateApiKey = httpsCallable<
  { botId: string; apiKey: string; model?: string; baseUrl?: string },
  { botId: string; hasApiKey: true; model: string; baseUrl?: string }
>(functions, "updateApiBotKey");
const updateApiModel = httpsCallable<{ botId: string; model: string }, { botId: string; model: string }>(functions, "updateApiBotModel");
const listModels = httpsCallable<
  { provider: string; apiKey?: string; botId?: string; baseUrl?: string },
  { models: { id: string }[] }
>(functions, "listApiModels");
const listProviders = httpsCallable<
  Record<string, never>,
  { providers: { id: string; label: string; defaultModel: string; defaultBaseUrl: string; allowsCustomBaseUrl: boolean }[] }
>(functions, "listBotProviders");

/** Renomme un de tes bots : même identifiant, donc même historique. Lève une erreur lisible (nom pris, réservé…). */
export async function renameBot(botId: string, name: string, subtitle?: string): Promise<void> {
  await rename({ botId, name, subtitle });
}

/** Retire un de tes bots : il est déconnecté tout de suite (ses jetons sont supprimés). */
export async function removeBot(botId: string): Promise<void> {
  await remove({ botId });
}

/** Met un de tes bots en repos jusqu'à `until` (ms epoch), ou le réveille avec `until = null`. */
export async function setBotRest(botId: string, until: number | null, reason?: string): Promise<void> {
  await rest({ botId, until, ...(reason ? { reason } : {}) });
}

const wake = httpsCallable<{ botId: string; action: "start" | "stop" }, { ok: boolean; requestedAt: number }>(functions, "requestWake");
const launcherToken = httpsCallable<Record<string, never>, { token: string; url: string }>(functions, "createLauncherToken");

/**
 * Réveille (`start`) ou endort (`stop`) un de tes bots : la demande est déposée sur sa fiche (`agent.wake`) et le lanceur
 * installé sur ta machine démarre ou arrête sa session. Réveiller lève aussi son repos.
 */
export async function requestBotWake(botId: string, action: "start" | "stop"): Promise<void> {
  await wake({ botId, action });
}

/** Crée (ou remplace) le jeton du lanceur local ; à montrer une seule fois, jamais à stocker dans le salon. */
export async function createLauncherToken(): Promise<{ token: string; url: string }> {
  return (await launcherToken({})).data;
}

/** Connect a bot through a model provider API. The key is sealed server-side and never returned. */
export async function createApiBot(input: {
  name: string;
  provider: string;
  model?: string;
  apiKey: string;
  subtitle?: string;
  baseUrl?: string;
}): Promise<{ botId: string; name: string; provider: string; model: string; baseUrl?: string }> {
  return (await createApi(input)).data;
}

/** Replace the sealed API key of an existing API bot. */
export async function updateApiBotKey(botId: string, apiKey: string, model?: string, baseUrl?: string): Promise<{ model: string; baseUrl?: string }> {
  return (await updateApiKey({ botId, apiKey, model, baseUrl })).data;
}

/** Change the model of an existing API bot without re-entering its key. */
export async function updateApiBotModel(botId: string, model: string): Promise<{ model: string }> {
  return (await updateApiModel({ botId, model })).data;
}

/** List models for a provider (fresh key or stored bot key). */
export async function listApiModels(input: {
  provider: string;
  apiKey?: string;
  botId?: string;
  baseUrl?: string;
}): Promise<{ id: string }[]> {
  return (await listModels(input)).data.models;
}

export interface BotProviderInfo {
  id: string;
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
  allowsCustomBaseUrl: boolean;
}

/** Catalog of API providers the connect form can offer. */
export async function listBotProviders(): Promise<BotProviderInfo[]> {
  return (await listProviders({})).data.providers;
}
