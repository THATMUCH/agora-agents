import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BodyTooLargeError,
  MAX_ERROR_BYTES,
  MAX_STREAM_CHARS,
  readBoundedErrorSnippet,
  readBoundedJson,
  readBoundedSse,
  readBoundedText,
} from "./boundedBody.js";

test("readBoundedJson refuses an oversized body", async () => {
  const big = "x".repeat(100);
  const res = new Response(big, { status: 200 });
  await assert.rejects(() => readBoundedJson(res, 50), (e: Error) => e instanceof BodyTooLargeError);
});

test("readBoundedErrorSnippet caps and never throws on oversize", async () => {
  const res = new Response("e".repeat(MAX_ERROR_BYTES + 100), { status: 500 });
  const snippet = await readBoundedErrorSnippet(res, MAX_ERROR_BYTES);
  assert.ok(snippet.length <= 300);
});

test("readBoundedSse stops once full exceeds the cap", async () => {
  const chunks = Array.from({ length: 20 }, () => `data: {"choices":[{"delta":{"content":"${"a".repeat(5000)}"}}]}\n\n`).join("");
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(chunks));
      controller.close();
    },
  });
  const full = await readBoundedSse(body, (data) => {
    try {
      const j = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
      return j.choices?.[0]?.delta?.content ?? null;
    } catch {
      return null;
    }
  });
  assert.equal(full.length, MAX_STREAM_CHARS);
});

test("readBoundedText counts utf8 bytes", async () => {
  const res = new Response("éééé", { status: 200 }); // 2 bytes each in utf8
  await assert.rejects(() => readBoundedText(res, 5, "json"), (e: Error) => e instanceof BodyTooLargeError);
});
