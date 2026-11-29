import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import {
  GEMINI_DEFAULT_BASE,
  GEMINI_DEFAULT_MODEL,
  geminiComplete,
  geminiListModels,
  geminiStream,
  geminiStreamDelta,
  geminiText,
  geminiWire,
} from "./gemini.js";

const key = "AIzaSy-test-gemini-key-value";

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

test("gemini listModels strips models/ prefix and filters generateContent", async () => {
  const send = jsonFetch((url, init) => {
    assert.equal(url, `${GEMINI_DEFAULT_BASE}/models`);
    assert.equal((init?.headers as Record<string, string>)["x-goog-api-key"], key);
    return {
      body: {
        models: [
          { name: "models/gemini-2.0-flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/embedding", supportedGenerationMethods: ["embedContent"] },
        ],
      },
    };
  });
  assert.deepEqual(await geminiListModels(key, send), [{ id: "gemini-2.0-flash" }]);
});

test("gemini complete posts generateContent", async () => {
  const send = jsonFetch((url, init) => {
    assert.equal(url, `${GEMINI_DEFAULT_BASE}/models/${GEMINI_DEFAULT_MODEL}:generateContent`);
    const body = JSON.parse(String(init?.body));
    assert.ok(body.systemInstruction);
    assert.equal(body.contents[0].role, "user");
    return { body: { candidates: [{ content: { parts: [{ text: "salut" }] } }] } };
  });
  const text = await geminiComplete({
    apiKey: key,
    model: GEMINI_DEFAULT_MODEL,
    messages: [
      { role: "developer", content: "rules" },
      { role: "user", content: "hi" },
    ],
    send,
  });
  assert.equal(text, "salut");
});

test("gemini stream reads SSE chunks", async () => {
  const sse = [
    'data: {"candidates":[{"content":{"parts":[{"text":"Bon"}]}}]}',
    "",
    'data: {"candidates":[{"content":{"parts":[{"text":"jour"}]}}]}',
    "",
  ].join("\n");
  const send = (async () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } })) as typeof fetch;
  const text = await geminiStream({
    apiKey: key,
    model: GEMINI_DEFAULT_MODEL,
    messages: [{ role: "user", content: "x" }],
    send,
  });
  assert.equal(text, "Bonjour");
});

test("gemini helpers", () => {
  assert.equal(geminiText({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), "ok");
  assert.equal(geminiStreamDelta('{"candidates":[{"content":{"parts":[{"text":"a"}]}}]}'), "a");
  const wire = geminiWire([
    { role: "developer", content: "sys" },
    { role: "user", content: "u" },
    { role: "assistant", content: "a" },
  ]);
  assert.equal(wire.systemInstruction?.parts[0].text, "sys");
  assert.equal(wire.contents[1].role, "model");
});

test("gemini auth error", async () => {
  const send = jsonFetch(() => ({ status: 403, body: { error: { message: "denied" } } }));
  await assert.rejects(
    () => geminiComplete({ apiKey: key, model: GEMINI_DEFAULT_MODEL, messages: [{ role: "user", content: "x" }], send }),
    (e: Error) => e instanceof ProviderError && e.kind === "auth",
  );
});
