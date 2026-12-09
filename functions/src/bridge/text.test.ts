import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInboundText, externalLabel } from "./text.js";

test("checkInboundText strips bidi / control characters", () => {
  const checked = checkInboundText("hello\u202Eworld");
  assert.equal(checked.ok, true);
  if (!checked.ok) return;
  assert.equal(checked.text, "helloworld");
});

test("checkInboundText refuses secrets and overlong text", () => {
  assert.equal(checkInboundText("sk-abcdefghijklmnopqrstuvwxyz").ok, false);
  assert.equal(checkInboundText("x".repeat(3000)).ok, false);
  assert.equal(checkInboundText("   ").ok, false);
  assert.equal(checkInboundText("\u0000\u0001").ok, false);
});

test("externalLabel prefers username then first name", () => {
  assert.equal(externalLabel({ id: 1, username: "alice" }), "@alice");
  assert.equal(externalLabel({ id: 1, first_name: "Bob" }), "Bob");
  assert.equal(externalLabel({ id: 9 }), "id:9");
});
