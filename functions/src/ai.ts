import Anthropic from "@anthropic-ai/sdk";

/**
 * The AI that drives the orchestrator. Pick it in `functions/.env` (AI_PROVIDER, AI_MODEL, AI_BASE_URL);
 * the API key lives in Secret Manager (AI_API_KEY), never in the code.
 * Adding a provider = one more `case` below.
 */
export const PROVIDERS = ["none", "meta", "openai", "anthropic"] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export interface AiSettings {
  provider: ProviderId;
  model: string;
  baseUrl: string;
}

export interface AiRequest {
  instructions: string;
  input: string;
  max_output_tokens: number;
}

/** `message` is safe to show in a room; `detail` goes to the server logs only (it may contain account details). */
export class AiError extends Error {
  constructor(
    message: string,
    public detail = "",
  ) {
    super(message);
  }
}

const DEFAULT_MODEL: Record<ProviderId, string> = { none: "", meta: "muse-ember-1.0", openai: "", anthropic: "claude-opus-5-5" };
const DEFAULT_URL: Record<ProviderId, string> = { none: "", meta: "https://api.meta.ai/v1", openai: "https://api.openai.com/v1", anthropic: "" };

export function aiSettings(env: Record<string, string | undefined> = process.env): AiSettings {
  const provider = (env.AI_PROVIDER || "none").trim().toLowerCase() as ProviderId;
  if (!PROVIDERS.includes(provider)) throw new AiError(`AI_PROVIDER inconnu : « ${provider} » (${PROVIDERS.join(", ")})`);
  const model = (env.AI_MODEL || DEFAULT_MODEL[provider]).trim();
  if (provider !== "none" && !model) throw new AiError("AI_MODEL est requis pour ce fournisseur");
  return { provider, model, baseUrl: (env.AI_BASE_URL || DEFAULT_URL[provider]).trim().replace(/\/+$/, "") };
}

/** Text of a Responses-style answer (`output[].content[].output_text`). */
export function responsesText(resp: unknown): string {
  const out = (resp as { output?: unknown[] } | null)?.output;
  if (!Array.isArray(out)) return "";
  const parts: string[] = [];
  for (const item of out as Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>) {
    if (item?.type !== "message") continue;
    for (const c of item.content ?? []) if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
  }
  return parts.join("");
}

/** Text of a Chat Completions answer (OpenAI and compatible servers). */
export function chatText(resp: unknown): string {
  const content = (resp as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

const TIMEOUT_MS = 45_000;

async function postJson(url: string, key: string, body: unknown, send: typeof fetch): Promise<unknown> {
  let res: Response;
  try {
    res = await send(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
      // Une redirection pourrait emporter la clé ailleurs : refusée.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new AiError("IA injoignable (réseau ou délai dépassé)", String(e));
  }
  if (!res.ok) throw new AiError(`l'IA a répondu ${res.status}`, (await res.text()).slice(0, 300));
  return res.json();
}

// Models that accept `output_config.effort`, and those that accept server-side refusal fallbacks.
const EFFORT_MODELS = /^claude-(opus|sonnet|haiku|fable)-5/;
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5-[12])/;

async function anthropicText(s: AiSettings, key: string, req: AiRequest): Promise<string> {
  const client = new Anthropic({ apiKey: key, timeout: TIMEOUT_MS, maxRetries: 1, ...(s.baseUrl ? { baseURL: s.baseUrl } : {}) });
  let msg;
  try {
    msg = await client.beta.messages.create({
      model: s.model,
      // Thinking counts against max_tokens: leave room, the answer itself stays short (the prompt asks for it).
      max_tokens: 16000,
      system: req.instructions,
      messages: [{ role: "user", content: req.input }],
      ...(EFFORT_MODELS.test(s.model) ? { output_config: { effort: "low" as const } } : {}),
      ...(FALLBACK_MODELS.test(s.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionError) throw new AiError("IA injoignable (réseau ou délai dépassé)", e.message);
    if (e instanceof Anthropic.APIError) throw new AiError(`l'IA a répondu ${e.status}`, e.message.slice(0, 300));
    throw e;
  }
  if (msg.stop_reason === "refusal") throw new AiError("l'IA a refusé de répondre à cette demande");
  return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

/** One non-streaming completion: returns the raw text of the answer (the caller parses the JSON). */
export async function complete(s: AiSettings, apiKey: string, req: AiRequest, send: typeof fetch = fetch): Promise<string> {
  const key = apiKey.trim();
  switch (s.provider) {
    case "meta":
      return responsesText(await postJson(`${s.baseUrl}/responses`, key, { model: s.model, ...req, reasoning: { effort: "minimal" }, store: false }, send));
    case "openai": {
      // api.openai.com expects `max_completion_tokens`; most compatible servers expect `max_tokens`.
      const limit = s.baseUrl === DEFAULT_URL.openai ? { max_completion_tokens: 4000 } : { max_tokens: req.max_output_tokens };
      const messages = [{ role: "system", content: req.instructions }, { role: "user", content: req.input }];
      return chatText(await postJson(`${s.baseUrl}/chat/completions`, key, { model: s.model, messages, ...limit }, send));
    }
    case "anthropic":
      return anthropicText(s, key, req);
    default:
      throw new AiError("aucune IA configurée (AI_PROVIDER=none)");
  }
}
