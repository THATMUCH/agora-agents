import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import { museChatText, museComplete, museListModels, museStream, museStreamDelta, museTurnMessages, MUSE_DEFAULT_BASE, MUSE_DEFAULT_MODEL } from "./muse.js";

const key = "LLM_1234567890_testsecretvalue";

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

test("listModels calls GET /models with Bearer auth", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const send = jsonFetch((url, init) => {
    seen.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization ?? null });
    return { body: { object: "list", data: [{ id: "muse-spark-1.3", object: "model", created: 1, owned_by: "meta" }] } };
  });
  const models = await museListModels(key, send);
  assert.deepEqual(models, [{ id: "muse-spark-1.3" }]);
  assert.equal(seen[0].url, `${MUSE_DEFAULT_BASE}/models`);
  assert.equal(seen[0].auth, `Bearer ${key}`);
});

test("complete posts chat/completions and reads choices[0].message.content", async () => {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  const send = jsonFetch((url, init) => {
    seen.push({ url, body: JSON.parse(String(init?.body)) });
    return { body: { choices: [{ message: { content: "hello from muse" } }] } };
  });
  const text = await museComplete({
    apiKey: key,
    model: MUSE_DEFAULT_MODEL,
    messages: [{ role: "user", content: "hi" }],
    send,
  });
  assert.equal(text, "hello from muse");
  assert.equal(seen[0].url, `${MUSE_DEFAULT_BASE}/chat/completions`);
  assert.equal(seen[0].body.model, MUSE_DEFAULT_MODEL);
  assert.equal(seen[0].body.stream, undefined);
});

test("stream reads SSE data lines and ignores [DONE]", async () => {
  const sse = ["data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}", "", "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}", "", "data: [DONE]", ""].join("\n");
  const send = (async () =>
    new Response(sse, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    })) as typeof fetch;
  const deltas: string[] = [];
  const text = await museStream({
    apiKey: key,
    model: MUSE_DEFAULT_MODEL,
    messages: [{ role: "user", content: "hi" }],
    onDelta: (d) => deltas.push(d),
    send,
  });
  assert.equal(text, "Hello");
  assert.deepEqual(deltas, ["Hel", "lo"]);
});

test("401 becomes a clear auth error without leaking the body", async () => {
  const send = jsonFetch(() => ({ status: 401, body: { error: { message: "bad key account-999" } } }));
  await assert.rejects(
    () => museComplete({ apiKey: key, model: MUSE_DEFAULT_MODEL, messages: [{ role: "user", content: "x" }], send }),
    (e: Error) => e instanceof ProviderError && e.kind === "auth" && /Clé API/.test(e.message) && !/account-999/.test(e.message),
  );
});

test("429 becomes a quota error", async () => {
  const send = jsonFetch(() => ({ status: 429, body: { error: "rate" } }));
  await assert.rejects(
    () => museListModels(key, send),
    (e: Error) => e instanceof ProviderError && e.kind === "quota" && /Quota/.test(e.message),
  );
});

test("network failure becomes a network error", async () => {
  const send = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(
    () => museComplete({ apiKey: key, model: MUSE_DEFAULT_MODEL, messages: [{ role: "user", content: "x" }], send }),
    (e: Error) => e instanceof ProviderError && e.kind === "network",
  );
});

test("helpers parse chat text and stream deltas", () => {
  assert.equal(museChatText({ choices: [{ message: { content: "ok" } }] }), "ok");
  assert.equal(museChatText({}), "");
  assert.equal(museStreamDelta("[DONE]"), null);
  assert.equal(museStreamDelta('{"choices":[{"delta":{"content":"a"}}]}'), "a");
});

test("turn messages put the instruction in a developer role", () => {
  const msgs = museTurnMessages({
    botName: "Spark",
    instruction: "Résume le fil",
    transcript: [
      { author: "Admin", text: "Bonjour" },
      { author: "Spark", text: "Salut" },
    ],
    context: "Objectif : tester",
  });
  assert.equal(msgs[0].role, "developer");
  assert.match(msgs[0].content, /Résume le fil/);
  assert.equal(msgs[1].role, "user");
  assert.equal(msgs[2].role, "assistant");
});
