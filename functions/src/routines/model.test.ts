import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SCHEDULE_TTL_MS, cleanRoutineInput, toPublicRoutine } from "./model.js";

const now = Date.parse("2026-11-29T12:00:00.000Z");

test("a weekday schedule is accepted and its next run is in the future", () => {
  const cleaned = cleanRoutineInput(
    { name: "Standup", roomId: "room1", botId: "atlas", prompt: "Fais le point.", trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" } },
    now,
  );
  assert.equal(cleaned.ok, true);
  if (!cleaned.ok) return;
  assert.equal(cleaned.value.triggerType, "schedule");
  assert.equal(cleaned.value.ttlMs, DEFAULT_SCHEDULE_TTL_MS);
  assert.equal(typeof cleaned.value.nextRunAt, "number");
  assert.ok((cleaned.value.nextRunAt ?? 0) > now);
});

test("a bad cron, a secret in the prompt, and a bad filter are refused", () => {
  assert.equal(cleanRoutineInput({ name: "X", roomId: "r", botId: "b", prompt: "ok", trigger: { type: "schedule", cron: "nope" } }, now).ok, false);
  const secret = "sk-" + "b".repeat(24);
  assert.equal(cleanRoutineInput({ name: "X", roomId: "r", botId: "b", prompt: secret, trigger: { type: "schedule", cron: "0 9 * * *" } }, now).ok, false);
  const filter = cleanRoutineInput(
    { name: "X", roomId: "r", botId: "b", prompt: "Regarde ${body.action}.", trigger: { type: "webhook", provider: "github", secret: "x".repeat(16), match: "body.action ==" } },
    now,
  );
  assert.equal(filter.ok, false);
});

test("a webhook routine keeps its provider and the public view hides the secret", () => {
  const cleaned = cleanRoutineInput(
    {
      name: "PR merged",
      roomId: "room1",
      botId: "atlas",
      prompt: "Une PR a été fusionnée : ${body.pull_request.title}",
      trigger: { type: "webhook", provider: "github", secret: "whsec_" + "c".repeat(16), match: 'body.action == "closed"' },
    },
    now,
  );
  assert.equal(cleaned.ok, true);
  if (!cleaned.ok) return;
  const pub = toPublicRoutine("abc123abc123abc123ab", { ...cleaned.value, createdAt: now });
  assert.equal(pub.provider, "github");
  assert.equal(JSON.stringify(pub).includes("whsec_"), false);
  assert.equal("secret" in pub, false);
});
