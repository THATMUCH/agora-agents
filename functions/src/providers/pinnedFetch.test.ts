import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareProviderRequest } from "../apiBot.js";
import { openaiProvider } from "./openai.js";
import { ProviderError } from "./errors.js";
import { createPinnedFetch } from "./pinnedFetch.js";

test("prepareProviderRequest re-checks a stored base URL before the call", async () => {
  await assert.rejects(
    () =>
      prepareProviderRequest(openaiProvider, "https://evil.test/v1", {
        allowPrivate: false,
        lookup: async () => ["127.0.0.1"],
        send: (async () => new Response("{}")) as typeof fetch,
      }),
    (e: Error) => e instanceof ProviderError,
  );
});

test("pinned lookup refuses a private resolution", async () => {
  const send = createPinnedFetch({
    allowPrivate: false,
    lookup: async () => ["169.254.169.254"],
  });
  await assert.rejects(
    () => send("https://evil.test/v1/models", { method: "GET", redirect: "error" }),
    (e: Error) => /privée|locale|private|local|fetch failed|Connect/i.test(e.message) || e instanceof ProviderError,
  );
});

test("pinned lookup fails when a later resolution turns private (rebinding)", async () => {
  let n = 0;
  const lookup = async () => {
    n += 1;
    return n === 1 ? ["1.2.3.4"] : ["10.0.0.1"];
  };
  // First prepare succeeds (public).
  const prepared = await prepareProviderRequest(openaiProvider, "https://rebinder.test/v1", {
    allowPrivate: false,
    lookup,
    send: (async () => new Response(JSON.stringify({ data: [] }), { status: 200 })) as typeof fetch,
  });
  assert.equal(prepared.baseUrl, "https://rebinder.test/v1");

  // Second check with the same hostname now resolves private → refused.
  await assert.rejects(
    () =>
      prepareProviderRequest(openaiProvider, "https://rebinder.test/v1", {
        allowPrivate: false,
        lookup,
        send: (async () => new Response("{}")) as typeof fetch,
      }),
    (e: Error) => e instanceof ProviderError,
  );
});
