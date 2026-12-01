import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closesOnEscape } from "./modalHooks";

describe("routines panel", () => {
  it("closes with Escape, like the other panels", () => {
    expect(closesOnEscape("Escape")).toBe(true);
    expect(closesOnEscape("Enter")).toBe(false);
    expect(closesOnEscape("Esc")).toBe(false);
    const source = readFileSync(new URL("./RoutinesPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("useEscapeClose(onClose)");
  });
});