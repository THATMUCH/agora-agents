import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { connectUi, connectUiLanguages } from "./connectUi";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string; label: string }[];

const JARGON = /\b(MCP|OAuth|Authenticate|next_turn|jeton|Brancher)\b/i;

describe("connect UI copy", () => {
  it("covers every site language with a non-empty button label", () => {
    expect(connectUiLanguages().sort()).toEqual(["en", "fr"]);
    expect(languages.map((item) => item.code).sort()).toEqual(["en", "fr"]);
    for (const item of languages) {
      const ui = connectUi(item.code);
      expect(ui.button.trim().length).toBeGreaterThan(0);
      expect(ui.dialogLabel).toBe(ui.button);
      expect(ui.authorizeTitle).toBe(ui.button);
      expect(ui.demoExplanation.trim().length).toBeGreaterThan(0);
      expect(ui.membersEmpty).toMatch(/Connect/i);
    }
  });

  it("uses the plain English label from the issue", () => {
    expect(connectUi("en").button).toBe("Connect a bot");
    expect(connectUi("fr").button).toBe("Connecter un bot");
  });

  it("keeps jargon out of primary button and section headings", () => {
    for (const code of connectUiLanguages()) {
      const ui = connectUi(code);
      for (const text of [ui.button, ui.onlineHeading, ui.connectedHeading, ui.launcherHeading, ui.remoteHeading, ui.authorizeTitle]) {
        expect(text).not.toMatch(JARGON);
      }
      // Technical names stay available as tooltips for people who want them.
      expect(ui.launcherTooltip.trim().length).toBeGreaterThan(0);
      expect(ui.remoteTooltip.trim().length).toBeGreaterThan(0);
    }
  });

  it("points the empty members panel at the single header button", () => {
    expect(connectUi("en").membersEmpty).toMatch(/room header/i);
    expect(connectUi("fr").membersEmpty).toMatch(/en-tête/i);
    expect(connectUi("en").membersEmpty).not.toMatch(/\+/);
    expect(connectUi("fr").membersEmpty).not.toMatch(/\+/);
  });
});
