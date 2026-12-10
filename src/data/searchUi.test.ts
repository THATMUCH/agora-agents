import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { opensSearchShortcut, searchUi, searchUiLanguages } from "./searchUi";

describe("search UI copy", () => {
  it("covers EN and FR with an honest hosted-limit message", () => {
    expect(searchUiLanguages().sort()).toEqual(["en", "fr"]);
    for (const code of searchUiLanguages()) {
      const ui = searchUi(code);
      expect(ui.button.trim().length).toBeGreaterThan(0);
      expect(ui.dialogLabel.trim().length).toBeGreaterThan(0);
      expect(ui.clientLimit.toLowerCase()).toMatch(/loaded|charg/);
      expect(ui.close.trim().length).toBeGreaterThan(0);
    }
    expect(searchUi("en").button).toBe("Search");
    expect(searchUi("fr").button).toBe("Rechercher");
    expect(searchUi("en").clientLimit).not.toEqual(searchUi("fr").clientLimit);
  });

  it("opens with Ctrl/Cmd+K and the panel closes on Escape", () => {
    expect(opensSearchShortcut({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true);
    expect(opensSearchShortcut({ key: "k", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false })).toBe(true);
    expect(opensSearchShortcut({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(false);
    const source = readFileSync(new URL("../components/SearchPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("useEscapeClose(onClose)");
  });
});
