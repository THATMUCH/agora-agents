import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

describe("keyboard focus", () => {
  it("gives buttons, tabs and inputs a clearly visible outline", () => {
    const rule = css.match(/button:focus-visible[\s\S]*?\}/)?.[0] ?? "";
    expect(rule).toContain("input:focus-visible");
    expect(rule).toContain(".tab:focus-visible");
    expect(rule).toContain(".room-tab:focus-visible");
    expect(rule).toContain("outline: 2px solid var(--accent)");
    expect(rule).toContain("outline-offset: 2px");
  });

  it("does not hide the outline on a focused control", () => {
    for (const block of css.split("}")) {
      if (!block.includes(":focus-visible")) continue;
      expect(block).not.toMatch(/outline:\s*none/);
      expect(block).not.toMatch(/outline:\s*0\b/);
      expect(block).not.toMatch(/outline:\s*2px solid\s+#fff/);
    }
  });
});