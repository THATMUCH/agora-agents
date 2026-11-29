import assert from "node:assert/strict";
import { test } from "node:test";
import { openApiKey, sealApiKey } from "./botSecrets.js";

const CRYPTO = "a".repeat(64);

test("seal and open round-trip", () => {
  const sealed = sealApiKey("LLM_1_secret", CRYPTO);
  assert.notEqual(sealed, "LLM_1_secret");
  assert.equal(openApiKey(sealed, CRYPTO), "LLM_1_secret");
});

test("wrong crypto key fails to open", () => {
  const sealed = sealApiKey("LLM_1_secret", CRYPTO);
  assert.throws(() => openApiKey(sealed, "b".repeat(64)));
});

test("passphrase crypto key also works via scrypt", () => {
  const sealed = sealApiKey("k", "local-dev-passphrase");
  assert.equal(openApiKey(sealed, "local-dev-passphrase"), "k");
});
