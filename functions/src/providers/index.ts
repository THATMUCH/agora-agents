import { anthropicProvider } from "./anthropic.js";
import { geminiProvider } from "./gemini.js";
import { grokProvider } from "./grok.js";
import { museProvider } from "./muse.js";
import { openaiProvider } from "./openai.js";
import { assertAgoraLocalNotInCloud } from "./ssrf.js";
import type { ModelProvider } from "./types.js";

export type { ChatMessage, CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";
export { ProviderError, errorFromStatus, networkError } from "./errors.js";
export { museProvider, MUSE_DEFAULT_BASE, MUSE_DEFAULT_MODEL, museTurnMessages } from "./muse.js";
export { openaiProvider, OPENAI_DEFAULT_BASE, OPENAI_DEFAULT_MODEL } from "./openai.js";
export { anthropicProvider, ANTHROPIC_DEFAULT_BASE, ANTHROPIC_DEFAULT_MODEL } from "./anthropic.js";
export { geminiProvider, GEMINI_DEFAULT_BASE, GEMINI_DEFAULT_MODEL } from "./gemini.js";
export { grokProvider, GROK_DEFAULT_BASE, GROK_DEFAULT_MODEL } from "./grok.js";
export { botTurnMessages } from "./turnMessages.js";
export { PROVIDER_TIMEOUT_MS } from "./timeout.js";
export { assertSafeBaseUrl, assertAgoraLocalNotInCloud, isBlockedIp, isLocalRuntime, type LookupFn } from "./ssrf.js";
export { createPinnedFetch } from "./pinnedFetch.js";
export { assertSafeModelId, isSafeModelId } from "./modelId.js";
export { MAX_JSON_BYTES, MAX_ERROR_BYTES, MAX_STREAM_CHARS, readBoundedJson, readBoundedText, readBoundedSse, BodyTooLargeError } from "./boundedBody.js";

// Fail closed if a hosted Functions process is misconfigured with AGORA_LOCAL.
assertAgoraLocalNotInCloud();

/** Providers available for API-connected bots. Add a new case here when supporting another vendor. */
export const BOT_PROVIDERS: Record<string, ModelProvider> = {
  muse: museProvider,
  openai: openaiProvider,
  anthropic: anthropicProvider,
  gemini: geminiProvider,
  grok: grokProvider,
};

export const BOT_PROVIDER_IDS = Object.keys(BOT_PROVIDERS);

export function getBotProvider(id: string): ModelProvider | null {
  return BOT_PROVIDERS[id] ?? null;
}
