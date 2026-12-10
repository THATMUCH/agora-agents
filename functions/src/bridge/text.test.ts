import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInboundText, externalLabel, sanitizeDisplayLabel, stripDangerousChars } from "./text.js";

test("checkInboundText keeps newlines and tabs", () => {
  const checked = checkInboundText("line one\nline two\n\n- item");
  assert.equal(checked.ok, true);
  if (!checked.ok) return;
  assert.equal(checked.text, "line one\nline two\n\n- item");
});

test("checkInboundText keeps ZWJ, ZWNJ, and FE0F", () => {
  const family = "👨\u200D👩\u200D👧";
  const checked = checkInboundText(`hi ${family} ❤️`);
  assert.equal(checked.ok, true);
  if (!checked.ok) return;
  assert.equal(checked.text.includes("\u200D"), true);
  assert.equal(checked.text.includes("\uFE0F"), true);
  // ZWNJ (Persian / Indic)
  const zwnj = checkInboundText("می‌خواهم");
  assert.equal(zwnj.ok, true);
  if (!zwnj.ok) return;
  assert.equal(zwnj.text.includes("\u200C"), true);
});

test("checkInboundText strips bidi / NUL but keeps structure", () => {
  assert.equal(stripDangerousChars("hello\u202Eworld"), "helloworld");
  assert.equal(stripDangerousChars("a\u0000b\tc\nd"), "ab\tc\nd");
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

test("sanitizeDisplayLabel strips newlines and brackets that forge a prefix line", () => {
  assert.equal(sanitizeDisplayLabel("Bob]\n[Telegram · @owner"), "Bob Telegram · @owner");
  assert.equal(sanitizeDisplayLabel("Alice[x]"), "Alice x");
  assert.equal(externalLabel({ id: 1, first_name: "Bob]\n[Telegram · @owner" }), "Bob Telegram · @owner");
  assert.equal(externalLabel({ id: 1, username: "alice" }), "@alice");
});

test("externalLabel prefers username then first name", () => {
  assert.equal(externalLabel({ id: 1, username: "alice" }), "@alice");
  assert.equal(externalLabel({ id: 1, first_name: "Bob" }), "Bob");
  assert.equal(externalLabel({ id: 9 }), "id:9");
});
