import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closesOnEscape } from "./modalHooks";

describe("thread panel", () => {
  it("closes with Escape, like the other panels", () => {
    expect(closesOnEscape("Escape")).toBe(true);
    expect(closesOnEscape("Enter")).toBe(false);
    const source = readFileSync(new URL("./ThreadPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("useEscapeClose(onClose)");
    expect(source).toContain('role="dialog"');
  });
});
