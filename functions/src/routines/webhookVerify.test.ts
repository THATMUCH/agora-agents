import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verifySignature } from "./webhookVerify.js";

const secret = "shh-secret-value";
const body = '{"action":"closed","number":42}';
const now = Date.parse("2026-11-29T12:00:00.000Z");
const nowS = Math.floor(now / 1000);

const githubSig = (b = body, s = secret) => `sha256=${createHmac("sha256", s).update(b).digest("hex")}`;

test("github: accepts a signature over the raw body", () => {
  assert.deepEqual(verifySignature("github", { rawBody: body, headers: { "x-hub-signature-256": githubSig() }, secret }, now), { ok: true });
});

test("github: rejects a different body, a different secret, and a missing header", () => {
  assert.equal(verifySignature("github", { rawBody: "{}", headers: { "x-hub-signature-256": githubSig() }, secret }, now).ok, false);
  assert.equal(verifySignature("github", { rawBody: body, headers: { "x-hub-signature-256": githubSig(body, "other-secret") }, secret }, now).ok, false);
  assert.equal(verifySignature("github", { rawBody: body, headers: {}, secret }, now).ok, false);
});

test("github: a signature of the wrong length is a rejection, not a throw", () => {
  for (const header of ["", "sha256=", "garbage", "sha256=abcd", "sha1=abcd"]) {
    assert.doesNotThrow(() => verifySignature("github", { rawBody: body, headers: { "x-hub-signature-256": header }, secret }, now));
    assert.equal(verifySignature("github", { rawBody: body, headers: { "x-hub-signature-256": header }, secret }, now).ok, false);
  }
});

test("slack: accepts a fresh v0 signature and rejects one outside the window", () => {
  const sig = (ts: string) => `v0=${createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}`;
  assert.deepEqual(
    verifySignature("slack", { rawBody: body, headers: { "x-slack-signature": sig(String(nowS)), "x-slack-request-timestamp": String(nowS) }, secret }, now),
    { ok: true },
  );
  const old = String(nowS - 3600);
  assert.equal(verifySignature("slack", { rawBody: body, headers: { "x-slack-signature": sig(old), "x-slack-request-timestamp": old }, secret }, now).ok, false);
  assert.equal(verifySignature("slack", { rawBody: body, headers: { "x-slack-signature": sig(String(nowS)) }, secret }, now).ok, false);
});

test("stripe: accepts a fresh v1 signature and any v1 during secret rotation", () => {
  const ts = String(nowS);
  const v1 = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  const other = createHmac("sha256", "previous-secret").update(`${ts}.${body}`).digest("hex");
  assert.equal(verifySignature("stripe", { rawBody: body, headers: { "stripe-signature": `t=${ts},v1=${v1}` }, secret }, now).ok, true);
  assert.equal(verifySignature("stripe", { rawBody: body, headers: { "stripe-signature": `t=${ts},v1=${other},v1=${v1}` }, secret }, now).ok, true);
  const old = String(nowS - 3600);
  const stale = createHmac("sha256", secret).update(`${old}.${body}`).digest("hex");
  assert.equal(verifySignature("stripe", { rawBody: body, headers: { "stripe-signature": `t=${old},v1=${stale}` }, secret }, now).ok, false);
});

test("standard webhooks: accepts v1 over id.timestamp.body", () => {
  const id = "msg_123";
  const ts = String(nowS);
  const sig = createHmac("sha256", secret).update(`${id}.${ts}.${body}`).digest("base64");
  assert.equal(
    verifySignature("standard", { rawBody: body, headers: { "webhook-signature": `v1,${sig}`, "webhook-id": id, "webhook-timestamp": ts }, secret }, now).ok,
    true,
  );
  assert.equal(verifySignature("standard", { rawBody: body, headers: { "webhook-signature": `v1,${sig}` }, secret }, now).ok, false);
});
