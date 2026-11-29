import assert from "node:assert/strict";
import { test } from "node:test";
import { compileMatch, evaluateMatch } from "./matchExpression.js";

const body = {
  action: "closed",
  number: 42,
  pull_request: { merged: true },
  repository: { full_name: "thatmuch/agora-agents" },
};
const ctx = { event: "pull_request", body, headers: { "x-github-event": "pull_request" }, output: "{}" };

test("is true only when the predicate holds", () => {
  assert.equal(evaluateMatch(compileMatch('event == "pull_request" && body.action == "closed" && body.pull_request.merged'), ctx), true);
  assert.equal(evaluateMatch(compileMatch('body.action == "opened"'), ctx), false);
});

test("reads headers", () => {
  assert.equal(evaluateMatch(compileMatch('headers["x-github-event"] == "pull_request"'), ctx), true);
});

test("a missing field is no match, not a fire", () => {
  const expr = compileMatch("body.pull_request.merged");
  assert.equal(evaluateMatch(expr, { ...ctx, body: { action: "opened" } }), false);
});

test("has() lets a filter guard a missing field", () => {
  const expr = compileMatch("has(body.pull_request) && body.pull_request.merged");
  assert.equal(evaluateMatch(expr, { ...ctx, body: { action: "opened" } }), false);
  assert.equal(evaluateMatch(expr, ctx), true);
});

test("a truthy non-boolean does not fire", () => {
  assert.equal(evaluateMatch(compileMatch("body.action"), ctx), false);
  assert.equal(evaluateMatch(compileMatch("body.number"), ctx), false);
});

test("an undeclared variable does not fire", () => {
  assert.equal(evaluateMatch(compileMatch("nosuchthing == 1"), ctx), false);
});

test("a syntax error fails at compile time", () => {
  assert.throws(() => compileMatch("body.action =="));
  assert.doesNotThrow(() => compileMatch('body.action == "opened"'));
});
