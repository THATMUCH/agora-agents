import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowed } from "./access.js";
import { aiSettings, chatText, complete, responsesText } from "./ai.js";

const req = { instructions: "system", input: "{}", max_output_tokens: 400 };
const fake = (body: unknown, status = 200) => {
  const calls: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
  const send = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { send, calls };
};

test("settings: no AI by default, sensible defaults, clear errors", () => {
  assert.equal(aiSettings({}).provider, "none");
  assert.equal(aiSettings({ AI_PROVIDER: "anthropic" }).model, "claude-opus-5-5");
  assert.equal(aiSettings({ AI_PROVIDER: "meta" }).baseUrl, "https://api.meta.ai/v1");
  assert.throws(() => aiSettings({ AI_PROVIDER: "openai" }), /AI_MODEL/);
  assert.throws(() => aiSettings({ AI_PROVIDER: "autre" }), /inconnu/);
});

test("meta: Responses API, nothing stored", async () => {
  const f = fake({ output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "ok" }] }] });
  assert.equal(await complete(aiSettings({ AI_PROVIDER: "meta" }), " k ", req, f.send), "ok");
  assert.equal(f.calls[0].url, "https://api.meta.ai/v1/responses");
  assert.equal(f.calls[0].body.store, false);
  assert.equal(f.calls[0].auth, "Bearer k");
});

test("openai-compatible: chat completions on the configured server", async () => {
  const f = fake({ choices: [{ message: { content: "salut" } }] });
  const s = aiSettings({ AI_PROVIDER: "openai", AI_MODEL: "m", AI_BASE_URL: "https://example.test/v1/" });
  assert.equal(await complete(s, "k", req, f.send), "salut");
  assert.equal(f.calls[0].url, "https://example.test/v1/chat/completions");
  assert.equal(f.calls[0].body.max_tokens, 400);
});

test("a local server without a key gets no Authorization header, and redirects are refused", async () => {
  const seen: Array<{ auth: string | undefined; redirect: string | undefined }> = [];
  const send = (async (_url: string, init: { headers: Record<string, string>; redirect?: string }) => {
    seen.push({ auth: init.headers.Authorization, redirect: init.redirect });
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  }) as unknown as typeof fetch;
  await complete(aiSettings({ AI_PROVIDER: "openai", AI_MODEL: "m", AI_BASE_URL: "http://127.0.0.1:1/v1" }), "", req, send);
  assert.deepEqual(seen, [{ auth: undefined, redirect: "error" }]);
});

test("errors never leak the response body", async () => {
  const f = fake({ error: "account 1234" }, 401);
  await assert.rejects(complete(aiSettings({ AI_PROVIDER: "meta" }), "k", req, f.send), (e: Error) => /401/.test(e.message) && !/1234/.test(e.message));
});

test("unreadable answers give an empty text", () => {
  assert.equal(responsesText({}), "");
  assert.equal(chatText({ choices: [] }), "");
});

test("access is closed by default", () => {
  assert.equal(isAllowed("a@example.com", ""), false);
  assert.equal(isAllowed("A@Example.com", "b@example.com, a@example.com"), true);
  assert.equal(isAllowed("c@example.com", "a@example.com"), false);
  assert.equal(isAllowed(undefined, "a@example.com"), false);
  assert.equal(isAllowed("c@example.com", "*"), true);
});
