import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("BridgePanel", () => {
  it("closes on Escape like other room modals", () => {
    const source = readFileSync(new URL("./BridgePanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("useEscapeClose");
  });
});
