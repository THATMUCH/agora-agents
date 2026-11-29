import assert from "node:assert/strict";
import { test } from "node:test";
import { OAuthError } from "../oauthCore.js";
import { modelPath } from "./gemini.js";
import { assertSafeModelId, isSafeModelId } from "./modelId.js";
import { ProviderError } from "./errors.js";

test("assertSafeModelId accepts normal ids and rejects path tricks", () => {
  assert.equal(assertSafeModelId("gemini-2.0-flash"), "gemini-2.0-flash");
  assert.equal(assertSafeModelId("models/gemini-2.0-flash"), "models/gemini-2.0-flash");
  assert.equal(isSafeModelId("claude-sonnet-4-5"), true);
  assert.throws(() => assertSafeModelId("../etc/passwd"), (e: Error) => e instanceof OAuthError);
  assert.throws(() => assertSafeModelId("a".repeat(200)), (e: Error) => e instanceof OAuthError);
  assert.throws(() => assertSafeModelId("bad id"), (e: Error) => e instanceof OAuthError);
  assert.throws(() => assertSafeModelId("x?y"), (e: Error) => e instanceof OAuthError);
});

test("gemini modelPath validates before interpolating", () => {
  assert.equal(modelPath("gemini-2.0-flash"), "models/gemini-2.0-flash");
  assert.throws(() => modelPath("../../../secret"), (e: Error) => e instanceof ProviderError);
});
