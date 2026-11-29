import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { assessWebhook } from "./assessWebhook.js";

const secret = "whsec_" + "d".repeat(16);
const now = Date.parse("2026-11-29T12:00:00.000Z");
const body = JSON.stringify({ action: "closed", pull_request: { title: "Fix the door", merged: true } });
const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

const routine = {
  enabled: true,
  provider: "github" as const,
  secret,
  match: 'body.action == "closed" && body.pull_request.merged',
  prompt: "PR fusionnée : ${body.pull_request.title}",
};

const headers = (extra: Record<string, string> = {}) => ({ "x-hub-signature-256": signature, "x-github-delivery": "deliv-1", "x-github-event": "pull_request", ...extra });

test("a signed delivery that matches renders the prompt", () => {
  const verdict = assessWebhook(routine, { rawBody: body, headers: headers(), now });
  assert.equal(verdict.status, 200);
  if (verdict.status !== 200) return;
  assert.equal(verdict.text, "PR fusionnée : Fix the door");
  assert.equal(verdict.deliveryKey, "deliv-1");
});

test("a bad signature is rejected with 401 and no explanation", () => {
  const verdict = assessWebhook(routine, { rawBody: body, headers: headers({ "x-hub-signature-256": "sha256=" + "ab".repeat(32) }), now });
  assert.deepEqual(verdict, { status: 401 });
});

test("a matching signature for the wrong event does not fire", () => {
  const other = JSON.stringify({ action: "opened" });
  const sig = `sha256=${createHmac("sha256", secret).update(other).digest("hex")}`;
  const verdict = assessWebhook(routine, { rawBody: other, headers: headers({ "x-hub-signature-256": sig, "x-github-delivery": "deliv-2" }), now });
  assert.equal(verdict.status, 204);
  if (verdict.status !== 204) return;
  assert.equal(verdict.reason, "nomatch");
  assert.equal(verdict.deliveryKey, "deliv-2");
});

test("a paused routine does not fire, and a delivery without an id is rejected", () => {
  const paused = assessWebhook({ ...routine, enabled: false }, { rawBody: body, headers: headers(), now });
  assert.equal(paused.status, 204);
  const { "x-github-delivery": _id, ...rest } = headers();
  assert.deepEqual(assessWebhook(routine, { rawBody: body, headers: rest, now }), { status: 401 });
});
