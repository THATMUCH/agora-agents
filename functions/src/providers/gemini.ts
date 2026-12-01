/**
 * Google Gemini (Generative Language API).
 * Auth: x-goog-api-key. Base: https://generativelanguage.googleapis.com/v1beta
 */
import { errorFromStatus, networkError, ProviderError } from "./errors.js";
import { readBoundedErrorSnippet, readBoundedJson, readBoundedSse } from "./boundedBody.js";
import { requireSafeModelId } from "./modelId.js";
import { PROVIDER_TIMEOUT_MS } from "./timeout.js";
import type { ChatMessage, CompleteOptions, ModelProvider, ProviderModel, StreamOptions } from "./types.js";

export const GEMINI_DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const GEMINI_DEFAULT_MODEL = "gemini-2.0-flash";

function baseOf(opts: { baseUrl?: string }): string {
  return (opts.baseUrl || GEMINI_DEFAULT_BASE).trim().replace(/\/+$/, "") || GEMINI_DEFAULT_BASE;
}

function headers(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey.trim(),
    ...extra,
  };
}

async function readError(res: Response): Promise<ProviderError> {
  return errorFromStatus(res.status, await readBoundedErrorSnippet(res));
}

/** Map room messages to Gemini `contents` + optional systemInstruction. */
export function geminiWire(messages: ChatMessage[]): {
  systemInstruction?: { parts: { text: string }[] };
  contents: { role: "user" | "model"; parts: { text: string }[] }[];
} {
  const systemParts: string[] = [];
  const contents: { role: "user" | "model"; parts: { text: string }[] }[] = [];
  for (const m of messages) {
    if (m.role === "system" || m.role === "developer") {
      systemParts.push(m.content);
      continue;
    }
    const role = m.role === "assistant" ? "model" : "user";
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += `\n\n${m.content}`;
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (!contents.length) contents.push({ role: "user", parts: [{ text: "Bonjour." }] });
  if (contents[0].role !== "user") contents.unshift({ role: "user", parts: [{ text: "(début)" }] });
  return {
    ...(systemParts.length ? { systemInstruction: { parts: [{ text: systemParts.join("\n\n") }] } } : {}),
    contents,
  };
}

/** Text from generateContent JSON. */
export function geminiText(resp: unknown): string {
  const parts = (resp as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> } | null)?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
}

/** One SSE data payload → text delta. */
export function geminiStreamDelta(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const text = geminiText(parsed);
  return text || null;
}

/** Build the models/… path segment after validating the id (no `..`, bounded charset). */
export function modelPath(model: string): string {
  const safe = requireSafeModelId(model);
  return safe.startsWith("models/") ? safe : `models/${safe}`;
}

async function postGenerate(opts: CompleteOptions, stream: boolean): Promise<Response> {
  const send = opts.send ?? fetch;
  const wire = geminiWire(opts.messages);
  const path = stream
    ? `${baseOf(opts)}/${modelPath(opts.model)}:streamGenerateContent?alt=sse`
    : `${baseOf(opts)}/${modelPath(opts.model)}:generateContent`;
  try {
    return await send(path, {
      method: "POST",
      headers: headers(opts.apiKey, stream ? { Accept: "text/event-stream" } : {}),
      body: JSON.stringify(wire),
      redirect: "error",
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
}

export async function geminiListModels(apiKey: string, send: typeof fetch = fetch, baseUrl?: string): Promise<ProviderModel[]> {
  const url = `${baseOf({ baseUrl })}/models`;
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
  const json = (await readBoundedJson(res)) as { models?: Array<{ name?: unknown; supportedGenerationMethods?: string[] }> };
  if (!Array.isArray(json.models)) throw new ProviderError("Réponse modèles illisible.", "bad_response");
  return json.models
    .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
    .map((m) => {
      const name = typeof m?.name === "string" ? m.name : "";
      const id = name.replace(/^models\//, "");
      return id ? { id } : null;
    })
    .filter((m): m is ProviderModel => !!m);
}

export async function geminiComplete(opts: CompleteOptions): Promise<string> {
  const res = await postGenerate(opts, false);
  if (!res.ok) throw await readError(res);
  const text = geminiText(await readBoundedJson(res));
  if (!text.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return text;
}

export async function geminiStream(opts: StreamOptions): Promise<string> {
  const res = await postGenerate(opts, true);
  if (!res.ok) throw await readError(res);
  if (!res.body) {
    const text = geminiText(await readBoundedJson(res));
    if (text) {
      opts.onDelta?.(text);
      return text;
    }
    throw new ProviderError("Flux de réponse absent.", "bad_response");
  }

  const full = await readBoundedSse(res.body, geminiStreamDelta, opts.onDelta);
  if (!full.trim()) throw new ProviderError("Le fournisseur a renvoyé une réponse vide.", "bad_response");
  return full;
}

export const geminiProvider: ModelProvider = {
  id: "gemini",
  label: "Gemini",
  defaultModel: GEMINI_DEFAULT_MODEL,
  defaultBaseUrl: GEMINI_DEFAULT_BASE,
  allowsCustomBaseUrl: false,
  listModels: geminiListModels,
  complete: geminiComplete,
  stream: geminiStream,
};
