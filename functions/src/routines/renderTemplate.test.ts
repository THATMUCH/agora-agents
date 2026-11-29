import assert from "node:assert/strict";
import { test } from "node:test";
import { renderTemplate } from "./renderTemplate.js";

const ctx = {
  event: "issues",
  body: { issue: { number: 23 }, repository: { full_name: "thatmuch/agora-agents" } },
  headers: {},
  output: '{\n  "issue": {}\n}',
};

test("interpolates expressions once", () => {
  assert.equal(renderTemplate("Triage ${body.repository.full_name}#${body.issue.number}.", ctx), "Triage thatmuch/agora-agents#23.");
});

test("leaves text without placeholders unchanged", () => {
  assert.equal(renderTemplate("A PR merged.", ctx), "A PR merged.");
});

test("output is an ordinary binding", () => {
  assert.match(renderTemplate("Payload:\n${output}", ctx), /"issue"/);
});

test("an unresolvable placeholder becomes empty", () => {
  assert.equal(renderTemplate("x${body.nope.deep}y", ctx), "xy");
});

test("substituted text is not scanned again", () => {
  assert.equal(renderTemplate("${body.title}", { ...ctx, body: { title: "${body.secret}" } }), "${body.secret}");
});
