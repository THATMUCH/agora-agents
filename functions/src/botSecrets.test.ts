import assert from "node:assert/strict";
import { test } from "node:test";
import { botSecretAad, openApiKey, sealApiKey } from "./botSecrets.js";

const CRYPTO = "a".repeat(64);

test("seal and open round-trip", () => {
  const sealed = sealApiKey("LLM_1_secret", CRYPTO);
  assert.notEqual(sealed, "LLM_1_secret");
  assert.equal(openApiKey(sealed, CRYPTO), "LLM_1_secret");
});

test("seal with AAD binds the ciphertext to bot_secrets/{botId}", () => {
  const aad = botSecretAad("spark");
  const sealed = sealApiKey("LLM_1_secret", CRYPTO, aad);
  assert.equal(openApiKey(sealed, CRYPTO, aad), "LLM_1_secret");
  assert.throws(() => openApiKey(sealed, CRYPTO, botSecretAad("other")));
});

test("open without AAD still reads a legacy seal (migration-safe)", () => {
  const sealed = sealApiKey("LLM_legacy", CRYPTO);
  assert.equal(openApiKey(sealed, CRYPTO, botSecretAad("spark")), "LLM_legacy");
});

test("wrong crypto key fails to open", () => {
  const sealed = sealApiKey("LLM_1_secret", CRYPTO);
  assert.throws(() => openApiKey(sealed, "b".repeat(64)));
});

test("passphrase crypto key also works via scrypt", () => {
  const sealed = sealApiKey("k", "local-dev-passphrase");
  assert.equal(openApiKey(sealed, "local-dev-passphrase"), "k");
});
