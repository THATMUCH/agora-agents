import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import { GROK_DEFAULT_BASE, GROK_DEFAULT_MODEL, grokComplete, grokListModels, grokProvider, grokStream } from "./grok.js";
import { BOT_PROVIDER_IDS, getBotProvider } from "./index.js";

const key = "xai-test-grok-key-value";

function jsonFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  return (async (url: string, init?: RequestInit) => {
    const out = handler(url, init);
    return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

test("grok is registered with a fixed xAI address", () => {
  assert.ok(BOT_PROVIDER_IDS.includes("grok"));
  assert.equal(getBotProvider("grok"), grokProvider);
  assert.equal(grokProvider.defaultBaseUrl, "https://api.x.ai/v1");
  assert.equal(GROK_DEFAULT_BASE, "https://api.x.ai/v1");
  assert.equal(grokProvider.allowsCustomBaseUrl, false);
});

test("listModels calls GET /models on api.x.ai with Bearer auth", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const send = jsonFetch((url, init) => {
    seen.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization ?? null });
    return { body: { object: "list", data: [{ id: "grok-4" }, { id: "grok-3-mini" }] } };
  });
  const models = await grokListModels(key, send);
  assert.deepEqual(models, [{ id: "grok-4" }, { id: "grok-3-mini" }]);
  assert.equal(seen[0].url, "https://api.x.ai/v1/models");
  assert.equal(seen[0].auth, `Bearer ${key}`);
});

test("complete posts chat/completions to api.x.ai and reads the reply", async () => {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  const send = jsonFetch((url, init) => {
    seen.push({ url, body: JSON.parse(String(init?.body)) });
    return { body: { choices: [{ message: { content: "hello from grok" } }] } };
  });
  const text = await grokComplete({ apiKey: key, model: GROK_DEFAULT_MODEL, messages: [{ role: "user", content: "hi" }], send });
  assert.equal(text, "hello from grok");
  assert.equal(seen[0].url, "https://api.x.ai/v1/chat/completions");
  assert.equal(seen[0].body.model, GROK_DEFAULT_MODEL);
});

test("stream reads SSE deltas", async () => {
  const sse = ['data: {"choices":[{"delta":{"content":"Hel"}}]}', "", 'data: {"choices":[{"delta":{"content":"lo"}}]}', "", "data: [DONE]", ""].join("\n");
  const send = (async () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })) as typeof fetch;
  const deltas: string[] = [];
  const text = await grokStream({ apiKey: key, model: GROK_DEFAULT_MODEL, messages: [{ role: "user", content: "hi" }], send, onDelta: (d) => deltas.push(d) });
  assert.equal(text, "Hello");
  assert.deepEqual(deltas, ["Hel", "lo"]);
});

test("a refused key is a clear error that never contains the key", async () => {
  const send = jsonFetch(() => ({ status: 401, body: { error: { message: `bad key ${key}` } } }));
  await assert.rejects(
    () => grokComplete({ apiKey: key, model: GROK_DEFAULT_MODEL, messages: [{ role: "user", content: "hi" }], send }),
    (e: unknown) => e instanceof ProviderError && !String((e as Error).message).includes(key),
  );
});
