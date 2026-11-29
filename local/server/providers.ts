// Les choix d'IA proposés dans les réglages. Les appels eux-mêmes sont ceux de `functions/src/ai.ts`.
import { AiError, PROVIDERS, type AiSettings, type ProviderId } from "../../functions/src/ai.js";

export const DEFAULTS: Record<ProviderId, { label: string; model: string; baseUrl: string }> = {
  none: { label: "Aucune IA (mode simple)", model: "", baseUrl: "" },
  meta: { label: "Muse (Meta)", model: "muse-ember-1.0", baseUrl: "https://api.meta.ai/v1" },
  openai: { label: "OpenAI ou service compatible", model: "", baseUrl: "https://api.openai.com/v1" },
  anthropic: { label: "Anthropic (Claude)", model: "claude-opus-5-5", baseUrl: "https://api.anthropic.com" },
};

/** Valeur transmise quand un service sur cette machine n'exige aucune clé : l'orchestrateur a quand même une IA. */
export const NO_KEY = "local";

export const isLoopback = (url: string) => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** Réglage propre et sûr : la clé ne part jamais en clair sur le réseau (https, ou http sur cette machine). */
export function cleanSettings(raw: { provider?: unknown; model?: unknown; baseUrl?: unknown }): AiSettings {
  const provider = String(raw.provider ?? "none") as ProviderId;
  if (!PROVIDERS.includes(provider)) throw new AiError("Fournisseur inconnu.");
  if (provider === "none") return { provider, model: "", baseUrl: "" };
  const model = String(raw.model ?? "").trim() || DEFAULTS[provider].model;
  if (!model) throw new AiError("Indique le nom du modèle.");
  const baseUrl = (String(raw.baseUrl ?? "").trim() || DEFAULTS[provider].baseUrl).replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new AiError("Adresse du service invalide.");
  }
  if (url.username || url.password) throw new AiError("L'adresse ne doit contenir ni identifiant ni mot de passe.");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(baseUrl))) throw new AiError("L'adresse doit être en https (http accepté seulement sur cet ordinateur).");
  return { provider, model, baseUrl };
}
