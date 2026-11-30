import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AGENT_NAME } from "../config";
import { connectUi, connectUiLanguages } from "./connectUi";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string; label: string }[];

const HEADING_JARGON = /\b(MCP|OAuth|Authenticate|next_turn|jeton|Brancher)\b/i;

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
      expect(ui.authorizeChecking.trim().length).toBeGreaterThan(0);
      expect(ui.launcherStep1Prefix.trim().length).toBeGreaterThan(0);
      expect(ui.generateToken.trim().length).toBeGreaterThan(0);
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
        expect(text).not.toMatch(HEADING_JARGON);
      }
      // Technical names stay visible next to the section, not title-only.
      expect(ui.onlineTechNote).toMatch(/next_turn/);
      expect(ui.launcherTechNote.trim().length).toBeGreaterThan(0);
      expect(ui.remoteTechNote).toMatch(/shown once|montré une seule fois/i);
      expect(ui.remoteTechNote).not.toMatch(/one-time|à usage unique/i);
    }
  });

  it("points the empty members panel at the single header button", () => {
    expect(connectUi("en").membersEmpty).toMatch(/room header/i);
    expect(connectUi("fr").membersEmpty).toMatch(/en-tête/i);
    expect(connectUi("en").membersEmpty).not.toMatch(/\+/);
    expect(connectUi("fr").membersEmpty).not.toMatch(/\+/);
  });

  it("keeps the room-participants label consistent with connectedHelp", () => {
    for (const code of connectUiLanguages()) {
      const ui = connectUi(code);
      expect(ui.connectedHelp).toContain(ui.roomParticipants);
    }
    expect(connectUi("en").roomParticipants).toBe("Room participants");
    expect(connectUi("fr").roomParticipants).toBe("Participants du salon");
  });

  it("names the orchestrator with AGENT_NAME in the launcher help", () => {
    expect(connectUi("en").launcherHelp).toContain(AGENT_NAME);
    expect(connectUi("fr").launcherHelp).toContain(AGENT_NAME);
    expect(connectUi("en").launcherHelp).not.toMatch(/\bThe orchestrator\b/);
  });

  it("ships English launcher steps without leftover French", () => {
    const ui = connectUi("en");
    const blob = [
      ui.launcherStep1Prefix,
      ui.launcherStep2,
      ui.generateToken,
      ui.generateTokenAgain,
      ui.launcherTokenHint,
      ui.launcherStep3Prefix,
      ui.launcherStep3Empty,
      ui.launcherStep3Suffix,
      ui.copyExample,
      ui.launcherStep4,
      ui.authorizeChecking,
    ].join("\n");
    expect(blob).not.toMatch(/Crée|Génère|Liste chaque|Lance le|Copier l'|Note ce jeton|Vérification/);
    expect(ui.authorizeChecking).toBe("Checking the request…");
  });

  it("exposes EN/FR API provider picker copy without hard-coding Muse-only wording", () => {
    expect(connectUi("en").apiTab).toBe("API");
    expect(connectUi("fr").apiTab).toBe("API");
    expect(connectUi("en").apiProviderLabel).toMatch(/Provider/i);
    expect(connectUi("fr").apiProviderLabel).toMatch(/Fournisseur/i);
    expect(connectUi("en").apiProviderHelp("openai")).toMatch(/OpenAI/);
    expect(connectUi("fr").apiProviderHelp("anthropic")).toMatch(/Anthropic/);
    expect(connectUi("en").apiBaseUrlHelp).toMatch(/https/i);
    expect(connectUi("en").apiIntro).not.toMatch(/^The room calls Muse Spark/);
    expect(connectUi("en").apiProviderFallbacks.map((p) => p.id)).toEqual(["muse", "openai", "anthropic", "gemini"]);
    expect(connectUi("fr").apiProviderFallbacks).toHaveLength(4);
  });

  it("keeps French out of the English ConnectUiCopy (leak test for #92)", () => {
    const ui = connectUi("en");
    const blob = collectConnectUiStrings(ui).join("\n");
    expect(blob).not.toMatch(/[àâçéèêëîïôûùüœ]/);
    for (const word of ["salon", "autoriser", "refuser", "demande", "fermer", "en ligne"]) {
      expect(blob.toLowerCase()).not.toMatch(new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`));
    }
    expect(ui.authorizeAllow).toBe("Authorize");
    expect(connectUi("fr").authorizeAllow).toBe("Autoriser");
    // Sanity: a French Authorize string in EN would fail the checks above.
    expect(ui.authorizeDoneTitle).toBe("Bot authorized");
    expect(ui.authorizeRequest("Claude", "127.0.0.1")).toMatch(/is asking to join the room/);
    expect(ui.authorizeReconnectLabel).toMatch(/^Reconnect an existing bot/);
  });
});

/** Flatten every English string from ConnectUiCopy, including interpolated helpers. */
function collectConnectUiStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (typeof value === "function") {
    const probes: unknown[][] = [
      ["x"],
      ["x", "y"],
      ["x", 1],
      ["x", undefined],
      ["muse"],
      ["openai"],
      ["anthropic"],
      ["gemini"],
      ["other"],
      ["Claude", "127.0.0.1"],
      ["room", 3],
    ];
    for (const args of probes) {
      try {
        const result = (value as (...a: unknown[]) => unknown)(...args);
        if (typeof result === "string") out.push(result);
      } catch {
        /* wrong arity for this helper */
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectConnectUiStrings(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectConnectUiStrings(item, out);
  }
  return out;
}
