/**
 * Shared OpenAI-compatible chat completions client (Muse Meta API, OpenAI, OpenRouter,
 * Ollama / LM Studio with an OpenAI-shaped /v1, …).
 */
import { errorFromStatus, networkError, ProviderError } from "./errors.js";
import { MAX_JSON_BYTES, readBoundedErrorSnippet, readBoundedJson, readBoundedSse } from "./boundedBody.js";
import { PROVIDER_TIMEOUT_MS } from "./timeout.js";
import type { CompleteOptions, ProviderModel, StreamOptions } from "./types.js";

export function normalizeBase(baseUrl: string, fallback: string): string {
  return (baseUrl || fallback).trim().replace(/\/+$/, "") || fallback;
}

export function bearerHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  const key = apiKey.trim();
  return {
    "Content-Type": "application/json",
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
    ...extra,
  };
}

async function readError(res: Response): Promise<ProviderError> {
  return errorFromStatus(res.status, await readBoundedErrorSnippet(res));
}

/** Text of a non-streaming chat completion (`choices[0].message.content`). */
export function openaiChatText(resp: unknown): string {
  const content = (resp as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

/** One SSE `data:` payload → next content delta, or null for keep-alive / [DONE] / empty. */
export function openaiStreamDelta(data: string): string | null {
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

async function postChat(opts: CompleteOptions, defaultBase: string, stream: boolean): Promise<Response> {
  const send = opts.send ?? fetch;
  const url = `${normalizeBase(opts.baseUrl || "", defaultBase)}/chat/completions`;
  const body = {
    model: opts.model,
    messages: opts.messages.map((m) => ({
      role: m.role === "developer" ? "system" : m.role,
      content: m.content,
    })),
    ...(stream ? { stream: true } : {}),
  };
  try {
    return await send(url, {
      method: "POST",
      headers: bearerHeaders(opts.apiKey, stream ? { Accept: "text/event-stream" } : {}),
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
}

export async function openaiListModels(
  apiKey: string,
  defaultBase: string,
  send: typeof fetch = fetch,
  baseUrl?: string,
): Promise<ProviderModel[]> {
  const url = `${normalizeBase(baseUrl || "", defaultBase)}/models`;
  let res: Response;
  try {
    res = await send(url, {
      method: "GET",
      headers: bearerHeaders(apiKey),
      redirect: "error",
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
  if (!res.ok) throw await readError(res);
  const json = (await readBoundedJson(res, MAX_JSON_BYTES)) as { data?: Array<{ id?: unknown }> };
  if (!Array.isArray(json.data)) throw new ProviderError("Réponse modèles illisible.", "bad_response");
  return json.data
    .map((m) => (typeof m?.id === "string" ? { id: m.id } : null))
    .filter((m): m is ProviderModel => !!m);
}

export async function openaiComplete(opts: CompleteOptions, defaultBase: string): Promise<string> {
  const res = await postChat(opts, defaultBase, false);
  if (!res.ok) throw await readError(res);
  const text = openaiChatText(await readBoundedJson(res));
  if (!text.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return text;
}

export async function openaiStream(opts: StreamOptions, defaultBase: string): Promise<string> {
  const res = await postChat(opts, defaultBase, true);
  if (!res.ok) throw await readError(res);
  if (!res.body) {
    const text = openaiChatText(await readBoundedJson(res));
    if (text) {
      opts.onDelta?.(text);
      return text;
    }
    throw new ProviderError("Flux de réponse absent.", "bad_response");
  }

  const full = await readBoundedSse(res.body, openaiStreamDelta, opts.onDelta);
  if (!full.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return full;
}
