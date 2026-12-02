/**
 * Grok (xAI) API, OpenAI-compatible.
 * Docs: https://docs.x.ai — base URL https://api.x.ai/v1, Bearer auth,
 * POST /chat/completions, GET /models, stream=true for SSE deltas.
 * The base URL is fixed here, so a Grok key can never be sent to another service by a typing mistake.
 */
import { openaiComplete, openaiListModels, openaiStream } from "./openaiCompat.js";
import type { CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const GROK_DEFAULT_BASE = "https://api.x.ai/v1";
export const GROK_DEFAULT_MODEL = "grok-4";

export async function grokListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  return openaiListModels(apiKey, GROK_DEFAULT_BASE, send, baseUrl);
}

export async function grokComplete(opts: CompleteOptions): Promise<string> {
  return openaiComplete(opts, GROK_DEFAULT_BASE);
}

export async function grokStream(opts: StreamOptions): Promise<string> {
  return openaiStream(opts, GROK_DEFAULT_BASE);
}

export const grokProvider: ModelProvider = {
  id: "grok",
  label: "Grok (xAI)",
  defaultModel: GROK_DEFAULT_MODEL,
  defaultBaseUrl: GROK_DEFAULT_BASE,
  /** Fixed public base URL, like Muse: no custom address in the form. */
  allowsCustomBaseUrl: false,
  listModels: grokListModels,
  complete: grokComplete,
  stream: grokStream,
};
