import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import { OPENAI_DEFAULT_BASE, OPENAI_DEFAULT_MODEL, openaiProviderComplete, openaiProviderListModels, openaiProviderStream } from "./openai.js";

const key = "sk-test-openai-key-value";

function jsonFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown } | Response) {
  return (async (url: string, init?: RequestInit) => {
    const out = handler(url, init);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out.body), {
      status: out.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

test("openai listModels uses the custom base URL", async () => {
  const seen: string[] = [];
  const send = jsonFetch((url) => {
    seen.push(url);
    return { body: { data: [{ id: "gpt-4o-mini" }] } };
  });
  const models = await openaiProviderListModels(key, send, "https://openrouter.ai/api/v1");
  assert.deepEqual(models, [{ id: "gpt-4o-mini" }]);
  assert.equal(seen[0], "https://openrouter.ai/api/v1/models");
});

test("openai complete posts chat/completions", async () => {
  const send = jsonFetch((url, init) => {
    assert.equal(url, `${OPENAI_DEFAULT_BASE}/chat/completions`);
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${key}`);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, OPENAI_DEFAULT_MODEL);
    assert.equal(body.messages[0].role, "system"); // developer → system
    return { body: { choices: [{ message: { content: "hi" } }] } };
  });
  const text = await openaiProviderComplete({
    apiKey: key,
    model: OPENAI_DEFAULT_MODEL,
    messages: [{ role: "developer", content: "rules" }, { role: "user", content: "x" }],
    send,
  });
  assert.equal(text, "hi");
});

test("openai stream reads SSE deltas", async () => {
  const sse = ['data: {"choices":[{"delta":{"content":"A"}}]}', "", 'data: {"choices":[{"delta":{"content":"B"}}]}', "", "data: [DONE]", ""].join("\n");
  const send = (async () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })) as typeof fetch;
  const text = await openaiProviderStream({
    apiKey: key,
    model: OPENAI_DEFAULT_MODEL,
    messages: [{ role: "user", content: "x" }],
    send,
  });
  assert.equal(text, "AB");
});

test("openai 401 becomes auth error", async () => {
  const send = jsonFetch(() => ({ status: 401, body: { error: "nope" } }));
  await assert.rejects(
    () => openaiProviderComplete({ apiKey: key, model: OPENAI_DEFAULT_MODEL, messages: [{ role: "user", content: "x" }], send }),
    (e: Error) => e instanceof ProviderError && e.kind === "auth",
  );
});
