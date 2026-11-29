/**
 * Muse Spark via the Meta Model API (OpenAI-compatible).
 * Docs: https://dev.meta.ai/docs/overview — base URL https://api.meta.ai/v1,
 * Bearer auth (MODEL_API_KEY / keys starting with LLM_), POST /chat/completions,
 * GET /models, stream=true for SSE deltas.
 */
import { openaiChatText, openaiComplete, openaiListModels, openaiStream, openaiStreamDelta } from "./openaiCompat.js";
import { botTurnMessages } from "./turnMessages.js";
import type { CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const MUSE_DEFAULT_BASE = "https://api.meta.ai/v1";
export const MUSE_DEFAULT_MODEL = "muse-spark-1.3";

/** @deprecated Prefer openaiChatText; kept for existing tests. */
export const museChatText = openaiChatText;
/** @deprecated Prefer openaiStreamDelta; kept for existing tests. */
export const museStreamDelta = openaiStreamDelta;

export async function museListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  return openaiListModels(apiKey, MUSE_DEFAULT_BASE, send, baseUrl);
}

export async function museComplete(opts: CompleteOptions): Promise<string> {
  return openaiComplete(opts, MUSE_DEFAULT_BASE);
}

export async function museStream(opts: StreamOptions): Promise<string> {
  return openaiStream(opts, MUSE_DEFAULT_BASE);
}

/** @deprecated Prefer botTurnMessages. */
export const museTurnMessages = botTurnMessages;

export const museProvider: ModelProvider = {
  id: "muse",
  label: "Muse (Meta Model API)",
  defaultModel: MUSE_DEFAULT_MODEL,
  defaultBaseUrl: MUSE_DEFAULT_BASE,
  /** Muse uses a fixed public base URL; custom overrides are not offered in the UI. */
  allowsCustomBaseUrl: false,
  listModels: museListModels,
  complete: museComplete,
  stream: museStream,
};
