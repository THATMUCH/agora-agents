import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asRoomBridge,
  cleanBridgeConfig,
  defaultBridge,
  isAllowlisted,
  toPublicBridge,
} from "./model.js";

test("default bridge is off with empty allow-list", () => {
  const b = defaultBridge();
  assert.equal(b.enabled, false);
  assert.equal(b.hasToken, false);
  assert.deepEqual(b.allowlist, []);
});

test("cleanBridgeConfig seals shape: valid token, chat id, allow-list", () => {
  const ok = cleanBridgeConfig({
    roomId: "room1",
    botToken: "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw",
    chatId: "-100123",
    allowlist: ["42", "42", "99"],
  });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.value.chatId, "-100123");
  assert.deepEqual(ok.value.allowlist, ["42", "99"]);
  assert.ok(ok.value.botToken);
});

test("cleanBridgeConfig refuses a token that looks wrong and never echoes it", () => {
  const bad = cleanBridgeConfig({ roomId: "room1", botToken: "not-a-token", chatId: "1", allowlist: [] });
  assert.equal(bad.ok, false);
  if (bad.ok) return;
  assert.match(bad.error, /token/i);
  assert.equal(bad.error.includes("not-a-token"), false);
});

test("cleanBridgeConfig refuses non-digit allow-list entries", () => {
  const bad = cleanBridgeConfig({ roomId: "room1", botToken: "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw", chatId: "1", allowlist: ["@alice"] });
  assert.equal(bad.ok, false);
});

test("isAllowlisted enforces the list server-side", () => {
  assert.equal(isAllowlisted(["1", "2"], 1), true);
  assert.equal(isAllowlisted(["1", "2"], "9"), false);
  assert.equal(isAllowlisted([], 1), false);
  assert.equal(isAllowlisted(["1"], undefined), false);
});

test("asRoomBridge and toPublicBridge never invent a token field", () => {
  const bridge = asRoomBridge({
    enabled: true,
    provider: "telegram",
    chatId: "1",
    hasToken: true,
    allowlist: ["7"],
    droppedCount: 3,
    notifyApprovals: true,
    notifyQuestions: true,
    botToken: "should-be-ignored",
  });
  assert.ok(bridge);
  const pub = toPublicBridge(bridge!, "https://example.com", "room1");
  assert.equal(pub.webhookUrl, "https://example.com/bridge/telegram/room1");
  assert.equal("botToken" in pub, false);
  assert.equal(JSON.stringify(pub).includes("should-be-ignored"), false);
});
