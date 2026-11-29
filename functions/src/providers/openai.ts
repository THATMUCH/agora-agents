/**
 * OpenAI-compatible provider: configurable base URL + key.
 * Works for api.openai.com, OpenRouter, Mistral, Ollama / LM Studio (`…/v1`), etc.
 */
import { openaiComplete, openaiListModels, openaiStream } from "./openaiCompat.js";
import type { CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const OPENAI_DEFAULT_BASE = "https://api.openai.com/v1";
export const OPENAI_DEFAULT_MODEL = "gpt-4o-mini";

export async function openaiProviderListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  return openaiListModels(apiKey, OPENAI_DEFAULT_BASE, send, baseUrl);
}

export async function openaiProviderComplete(opts: CompleteOptions): Promise<string> {
  return openaiComplete(opts, OPENAI_DEFAULT_BASE);
}

export async function openaiProviderStream(opts: StreamOptions): Promise<string> {
  return openaiStream(opts, OPENAI_DEFAULT_BASE);
}

export const openaiProvider: ModelProvider = {
  id: "openai",
  label: "OpenAI-compatible",
  defaultModel: OPENAI_DEFAULT_MODEL,
  defaultBaseUrl: OPENAI_DEFAULT_BASE,
  allowsCustomBaseUrl: true,
  listModels: openaiProviderListModels,
  complete: openaiProviderComplete,
  stream: openaiProviderStream,
};
