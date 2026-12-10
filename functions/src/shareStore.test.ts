import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publicShareStatus, shareConfigFrom } from "./shareStore.js";
import { hashShareToken } from "./shareTokens.js";

describe("shareConfigFrom / publicShareStatus", () => {
  it("reads enabled config and hides token material from the public status", () => {
    const hash = hashShareToken("shr_" + "a".repeat(48));
    const config = shareConfigFrom({
      share: {
        enabled: true,
        tokenHash: hash,
        sinceTs: 100,
        includeNote: true,
        includeMemory: false,
        createdAt: 50,
        updatedAt: 60,
      },
    });
    assert.ok(config);
    assert.equal(config!.tokenHash, hash);
    const status = publicShareStatus(config);
    assert.deepEqual(status, {
      enabled: true,
      sinceTs: 100,
      includeNote: true,
      includeMemory: false,
      createdAt: 50,
    });
    assert.ok(!("tokenHash" in status));
  });

  it("treats missing or disabled share as off", () => {
    assert.equal(shareConfigFrom({}), null);
    assert.equal(publicShareStatus(null).enabled, false);
    assert.equal(
      publicShareStatus(
        shareConfigFrom({
          share: { enabled: false, tokenHash: "", sinceTs: 0, includeNote: false, includeMemory: false, createdAt: 0, updatedAt: 0 },
        }),
      ).enabled,
      false,
    );
  });
});
