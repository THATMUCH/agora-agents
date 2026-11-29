import { museProvider } from "./muse.js";
import type { ModelProvider } from "./types.js";

export type { ChatMessage, CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";
export { ProviderError, errorFromStatus, networkError } from "./errors.js";
export { museProvider, MUSE_DEFAULT_BASE, MUSE_DEFAULT_MODEL, museTurnMessages } from "./muse.js";

/** Providers available for API-connected bots. Add a new case here when supporting another vendor. */
export const BOT_PROVIDERS: Record<string, ModelProvider> = {
  muse: museProvider,
};

export const BOT_PROVIDER_IDS = Object.keys(BOT_PROVIDERS);

export function getBotProvider(id: string): ModelProvider | null {
  return BOT_PROVIDERS[id] ?? null;
}
