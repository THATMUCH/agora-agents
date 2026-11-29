/**
 * Small interface for model providers used by API-connected bots.
 * One implementation per vendor; the orchestrator only talks to this surface.
 */

export interface ChatMessage {
  role: "system" | "developer" | "user" | "assistant";
  content: string;
}

export interface ProviderModel {
  id: string;
}

export interface CompleteOptions {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  /** Injected for tests. Defaults to global fetch. */
  send?: typeof fetch;
  /** Optional override of the provider default base URL (trimmed, no trailing slash). */
  baseUrl?: string;
}

export interface StreamOptions extends CompleteOptions {
  /** Called for each text delta. The full reply is still returned when the stream ends. */
  onDelta?: (text: string) => void;
}

export interface ModelProvider {
  /** Stable id used in bot records (`muse`, `openai`, `anthropic`, `gemini`, …). */
  id: string;
  /** Short label for the UI. */
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
  /** When true the connect form may send a custom base URL (OpenAI-compatible). */
  allowsCustomBaseUrl?: boolean;
  listModels(apiKey: string, send?: typeof fetch, baseUrl?: string): Promise<ProviderModel[]>;
  complete(opts: CompleteOptions): Promise<string>;
  stream(opts: StreamOptions): Promise<string>;
}
