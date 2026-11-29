/**
 * Muse Spark via the Meta Model API (OpenAI-compatible).
 * Docs: https://dev.meta.ai/docs/overview — base URL https://api.meta.ai/v1,
 * Bearer auth (MODEL_API_KEY / keys starting with LLM_), POST /chat/completions,
 * GET /models, stream=true for SSE deltas.
 */
import { errorFromStatus, networkError, ProviderError } from "./errors.js";
import type { ChatMessage, CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const MUSE_DEFAULT_BASE = "https://api.meta.ai/v1";
export const MUSE_DEFAULT_MODEL = "muse-spark-1.3";

const TIMEOUT_MS = 90_000;

function baseOf(opts: { baseUrl?: string }): string {
  return (opts.baseUrl || MUSE_DEFAULT_BASE).trim().replace(/\/+$/, "") || MUSE_DEFAULT_BASE;
}

function authHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  const key = apiKey.trim();
  return {
    "Content-Type": "application/json",
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
    ...extra,
  };
}

async function readError(res: Response): Promise<ProviderError> {
  let snippet = "";
  try {
    snippet = (await res.text()).slice(0, 300);
  } catch {
    /* ignore */
  }
  return errorFromStatus(res.status, snippet);
}

/** Text of a non-streaming chat completion (`choices[0].message.content`). */
export function museChatText(resp: unknown): string {
  const content = (resp as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

/** One SSE `data:` payload → next content delta, or null for keep-alive / [DONE] / empty. */
export function museStreamDelta(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed || trimmed === "[DONE]") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const delta = (parsed as { choices?: Array<{ delta?: { content?: unknown } }> })?.choices?.[0]?.delta?.content;
  return typeof delta === "string" && delta ? delta : null;
}

async function postChat(opts: CompleteOptions, stream: boolean): Promise<Response> {
  const send = opts.send ?? fetch;
  const url = `${baseOf(opts)}/chat/completions`;
  const body = {
    model: opts.model,
    messages: opts.messages.map((m) => ({ role: m.role, content: m.content })),
    ...(stream ? { stream: true } : {}),
  };
  try {
    return await send(url, {
      method: "POST",
      headers: authHeaders(opts.apiKey, stream ? { Accept: "text/event-stream" } : {}),
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
}

export async function museListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  const url = `${baseOf({ baseUrl })}/models`;
  let res: Response;
  try {
    res = await send(url, {
      method: "GET",
      headers: authHeaders(apiKey),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
  if (!res.ok) throw await readError(res);
  const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
  if (!Array.isArray(json.data)) throw new ProviderError("Réponse modèles illisible.", "bad_response");
  return json.data
    .map((m) => (typeof m?.id === "string" ? { id: m.id } : null))
    .filter((m): m is ProviderModel => !!m);
}

export async function museComplete(opts: CompleteOptions): Promise<string> {
  const res = await postChat(opts, false);
  if (!res.ok) throw await readError(res);
  const text = museChatText(await res.json());
  if (!text.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return text;
}

export async function museStream(opts: StreamOptions): Promise<string> {
  const res = await postChat(opts, true);
  if (!res.ok) throw await readError(res);
  if (!res.body) {
    // Some mocks return JSON without a body stream: fall back to a one-shot parse.
    const text = museChatText(await res.json());
    if (text) {
      opts.onDelta?.(text);
      return text;
    }
    throw new ProviderError("Flux de réponse absent.", "bad_response");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trimStart();
      const delta = museStreamDelta(data);
      if (delta) {
        full += delta;
        opts.onDelta?.(delta);
      }
    }
  }
  if (buffer.startsWith("data:")) {
    const delta = museStreamDelta(buffer.slice(5).trimStart());
    if (delta) {
      full += delta;
      opts.onDelta?.(delta);
    }
  }
  if (!full.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return full;
}

/** Build the messages array for a room turn: developer instruction + recent transcript. */
export function museTurnMessages(input: {
  botName: string;
  instruction: string | null;
  transcript: { author: string; text: string }[];
  context?: string;
}): ChatMessage[] {
  const rules = [
    `Tu es ${input.botName}, un agent dans un salon de discussion partagé.`,
    "Réponds en une seule réponse claire, sans préambule inutile.",
    "N'invente pas de secrets, de jetons ni de clés. Ne propose rien qui nécessite une validation humaine sans le dire clairement.",
    input.context?.trim() ? `Contexte du salon :\n${input.context.trim().slice(0, 1500)}` : "",
    input.instruction?.trim() ? `Consigne pour ce tour :\n${input.instruction.trim()}` : "Réponds à la dernière demande de l'humain dans le fil.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages: ChatMessage[] = [{ role: "developer", content: rules }];
  for (const line of input.transcript.slice(-20)) {
    const role = line.author === input.botName ? "assistant" : "user";
    const content = role === "user" ? `${line.author}: ${line.text}` : line.text;
    messages.push({ role, content: content.slice(0, 2000) });
  }
  if (messages.length === 1) {
    messages.push({ role: "user", content: input.instruction?.trim() || "Bonjour." });
  }
  return messages;
}

export const museProvider: ModelProvider = {
  id: "muse",
  label: "Muse (Meta Model API)",
  defaultModel: MUSE_DEFAULT_MODEL,
  defaultBaseUrl: MUSE_DEFAULT_BASE,
  listModels: museListModels,
  complete: museComplete,
  stream: museStream,
};
