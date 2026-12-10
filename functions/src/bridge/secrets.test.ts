import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bridgeSecretAad,
  newWebhookSecret,
  openBridgePayload,
  sealBridgePayload,
} from "./secrets.js";

const CRYPTO = "a".repeat(64);

test("sealBridgePayload stores token and webhook secret without plaintext", () => {
  const sealed = sealBridgePayload(
    { botToken: "123456:SECRETTOKENVALUEHERE", webhookSecret: "whsec" },
    CRYPTO,
    "room1",
  );
  assert.ok(!sealed.includes("SECRETTOKENVALUEHERE"));
  assert.ok(!sealed.includes("whsec"));
  const opened = openBridgePayload(sealed, CRYPTO, "room1");
  assert.equal(opened.botToken, "123456:SECRETTOKENVALUEHERE");
  assert.equal(opened.webhookSecret, "whsec");
});

test("AAD binds ciphertext to bridge_secrets/{roomId}", () => {
  const sealed = sealBridgePayload({ botToken: "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw", webhookSecret: "abc" }, CRYPTO, "room1");
  assert.throws(() => openBridgePayload(sealed, CRYPTO, "other-room"));
  assert.equal(bridgeSecretAad("room1"), "bridge_secrets/room1");
});

test("wrong crypto key cannot open a sealed bridge secret", () => {
  const sealed = sealBridgePayload({ botToken: "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw", webhookSecret: "abc" }, CRYPTO, "room1");
  assert.throws(() => openBridgePayload(sealed, "b".repeat(64), "room1"));
});

test("newWebhookSecret is long and unique", () => {
  const a = newWebhookSecret();
  const b = newWebhookSecret();
  assert.equal(a.length, 64);
  assert.notEqual(a, b);
});
