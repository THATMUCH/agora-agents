/**
 * Anthropic Messages API (https://api.anthropic.com).
 * Auth: x-api-key + anthropic-version. No AGPL code; plain fetch only.
 */
import { errorFromStatus, networkError, ProviderError } from "./errors.js";
import { PROVIDER_TIMEOUT_MS } from "./timeout.js";
import type { ChatMessage, CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const ANTHROPIC_DEFAULT_BASE = "https://api.anthropic.com";
export const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-4-5";
export const ANTHROPIC_VERSION = "2023-06-01";

function baseOf(opts: { baseUrl?: string }): string {
  return (opts.baseUrl || ANTHROPIC_DEFAULT_BASE).trim().replace(/\/+$/, "") || ANTHROPIC_DEFAULT_BASE;
}

function headers(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-api-key": apiKey.trim(),
    "anthropic-version": ANTHROPIC_VERSION,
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

/** Split developer/system messages from the turn transcript for the Messages API. */
export function anthropicWireMessages(messages: ChatMessage[]): { system: string; messages: { role: "user" | "assistant"; content: string }[] } {
  const systemParts: string[] = [];
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages) {
    if (m.role === "system" || m.role === "developer") {
      systemParts.push(m.content);
      continue;
    }
    const role = m.role === "assistant" ? "assistant" : "user";
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content += `\n\n${m.content}`;
    } else {
      out.push({ role, content: m.content });
    }
  }
  if (!out.length) out.push({ role: "user", content: "Bonjour." });
  if (out[0].role !== "user") out.unshift({ role: "user", content: "(début)" });
  return { system: systemParts.join("\n\n"), messages: out };
}

/** Text of a non-streaming Messages response. */
export function anthropicText(resp: unknown): string {
  const blocks = (resp as { content?: Array<{ type?: string; text?: unknown }> } | null)?.content;
  if (!Array.isArray(blocks)) return "";
  return blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join("");
}

/** One SSE data payload → text delta, or null. */
export function anthropicStreamDelta(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const ev = parsed as { type?: string; delta?: { type?: string; text?: unknown } };
  if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && typeof ev.delta.text === "string" && ev.delta.text) {
    return ev.delta.text;
  }
  return null;
}

async function postMessages(opts: CompleteOptions, stream: boolean): Promise<Response> {
  const send = opts.send ?? fetch;
  const wire = anthropicWireMessages(opts.messages);
  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: 4096,
    messages: wire.messages,
    ...(wire.system ? { system: wire.system } : {}),
    ...(stream ? { stream: true } : {}),
  };
  try {
    return await send(`${baseOf(opts)}/v1/messages`, {
      method: "POST",
      headers: headers(opts.apiKey, stream ? { Accept: "text/event-stream" } : {}),
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
}

export async function anthropicListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  const url = `${baseOf({ baseUrl })}/v1/models`;
  let res: Response;
  try {
    res = await send(url, {
      method: "GET",
      headers: headers(apiKey),
      redirect: "error",
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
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

export async function anthropicComplete(opts: CompleteOptions): Promise<string> {
  const res = await postMessages(opts, false);
  if (!res.ok) throw await readError(res);
  const text = anthropicText(await res.json());
  if (!text.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return text;
}

export async function anthropicStream(opts: StreamOptions): Promise<string> {
  const res = await postMessages(opts, true);
  if (!res.ok) throw await readError(res);
  if (!res.body) {
    const text = anthropicText(await res.json());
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
      const delta = anthropicStreamDelta(line.slice(5).trimStart());
      if (delta) {
        full += delta;
        opts.onDelta?.(delta);
      }
    }
  }
  if (buffer.startsWith("data:")) {
    const delta = anthropicStreamDelta(buffer.slice(5).trimStart());
    if (delta) {
      full += delta;
      opts.onDelta?.(delta);
    }
  }
  if (!full.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return full;
}

export const anthropicProvider: ModelProvider = {
  id: "anthropic",
  label: "Anthropic",
  defaultModel: ANTHROPIC_DEFAULT_MODEL,
  defaultBaseUrl: ANTHROPIC_DEFAULT_BASE,
  allowsCustomBaseUrl: false,
  listModels: anthropicListModels,
  complete: anthropicComplete,
  stream: anthropicStream,
};
