import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ANTHROPIC_DEFAULT_BASE,
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_VERSION,
  anthropicComplete,
  anthropicListModels,
  anthropicStream,
  anthropicStreamDelta,
  anthropicText,
  anthropicWireMessages,
} from "./anthropic.js";
import { ProviderError } from "./errors.js";

const key = "sk-ant-test-key-value";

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

test("anthropic listModels uses x-api-key and anthropic-version", async () => {
  const send = jsonFetch((url, init) => {
    assert.equal(url, `${ANTHROPIC_DEFAULT_BASE}/v1/models`);
    const h = init?.headers as Record<string, string>;
    assert.equal(h["x-api-key"], key);
    assert.equal(h["anthropic-version"], ANTHROPIC_VERSION);
    return { body: { data: [{ id: "claude-sonnet-4-5" }] } };
  });
  assert.deepEqual(await anthropicListModels(key, send), [{ id: "claude-sonnet-4-5" }]);
});

test("anthropic complete posts /v1/messages with system + messages", async () => {
  const send = jsonFetch((url, init) => {
    assert.equal(url, `${ANTHROPIC_DEFAULT_BASE}/v1/messages`);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, ANTHROPIC_DEFAULT_MODEL);
    assert.match(body.system, /rules/);
    assert.equal(body.messages[0].role, "user");
    return { body: { content: [{ type: "text", text: "bonjour" }] } };
  });
  const text = await anthropicComplete({
    apiKey: key,
    model: ANTHROPIC_DEFAULT_MODEL,
    messages: [
      { role: "developer", content: "rules" },
      { role: "user", content: "hi" },
    ],
    send,
  });
  assert.equal(text, "bonjour");
});

test("anthropic stream reads content_block_delta", async () => {
  const sse = [
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}',
    "",
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}',
    "",
    'data: {"type":"message_stop"}',
    "",
  ].join("\n");
  const send = (async () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })) as typeof fetch;
  const text = await anthropicStream({
    apiKey: key,
    model: ANTHROPIC_DEFAULT_MODEL,
    messages: [{ role: "user", content: "x" }],
    send,
  });
  assert.equal(text, "Hello");
});

test("anthropic helpers", () => {
  assert.equal(anthropicText({ content: [{ type: "text", text: "ok" }] }), "ok");
  assert.equal(anthropicStreamDelta('{"type":"content_block_delta","delta":{"type":"text_delta","text":"a"}}'), "a");
  const wire = anthropicWireMessages([
    { role: "developer", content: "sys" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
  ]);
  assert.equal(wire.system, "sys");
  assert.equal(wire.messages.length, 2);
});

test("anthropic 429 is quota", async () => {
  const send = jsonFetch(() => ({ status: 429, body: { error: "rate" } }));
  await assert.rejects(
    () => anthropicListModels(key, send),
    (e: Error) => e instanceof ProviderError && e.kind === "quota",
  );
});
