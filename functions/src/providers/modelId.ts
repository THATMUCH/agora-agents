/**
 * Safe model ids for provider URLs (especially Gemini path segments).
 */
import { OAuthError } from "../oauthCore.js";
import { ProviderError } from "./errors.js";

const MODEL_ID_RE = /^[A-Za-z0-9._:/-]{1,128}$/;

/** True when `raw` is safe to interpolate into a provider URL path. */
export function isSafeModelId(raw: string): boolean {
  const model = raw.trim();
  return !!model && MODEL_ID_RE.test(model) && !model.includes("..");
}

/** Return a trimmed model id or throw an OAuthError (connect / update callables). */
export function assertSafeModelId(raw: string): string {
  const model = raw.trim();
  if (!model) throw new OAuthError("invalid_request", "Indique un modèle.");
  if (!isSafeModelId(model)) throw new OAuthError("invalid_request", "Identifiant de modèle invalide.");
  return model;
}

/** Same check for provider call sites (ProviderError). */
export function requireSafeModelId(raw: string): string {
  const model = raw.trim();
  if (!isSafeModelId(model)) throw new ProviderError("Identifiant de modèle invalide.", "other");
  return model;
}
