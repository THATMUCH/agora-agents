import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AGENT_NAME } from "../config";
import { connectUi, connectUiLanguages, type ConnectUiCopy } from "./connectUi";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string; label: string }[];

const HEADING_JARGON = /\b(MCP|OAuth|Authenticate|next_turn|jeton|Brancher)\b/i;

/** Keys whose EN and FR values are intentionally identical (protocol / product labels). */
const ALLOW_SAME_EN_FR = new Set<keyof ConnectUiCopy>(["apiProviderFallbacks"]);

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
      for (const text of [ui.button, ui.onlineHeading, ui.connectedHeading, ui.launcherHeading, ui.remoteHeading, ui.authorizeTitle, ui.projectHeading]) {
        expect(text).not.toMatch(HEADING_JARGON);
      }
      expect(ui.projectTechNote).toMatch(/agora-room project/);
      expect(ui.copyProjectSection.trim().length).toBeGreaterThan(0);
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
    expect(connectUi("en").add).toBe("Add");
    expect(connectUi("fr").add).toBe("Ajouter");
    expect(connectUi("fr").advanced).toBe("Réglages avancés");
    expect(connectUi("en").apiProviderLabel).toMatch(/Provider/i);
    expect(connectUi("fr").apiProviderLabel).toMatch(/Fournisseur/i);
    expect(connectUi("en").apiProviderHelp("openai")).toMatch(/OpenAI/);
    expect(connectUi("fr").apiProviderHelp("anthropic")).toMatch(/Anthropic/);
    expect(connectUi("en").apiBaseUrlHelp).toMatch(/https/i);
    expect(connectUi("en").addIntro).not.toMatch(/Muse/);
    expect(connectUi("en").apiProviderFallbacks.map((p) => p.id)).toEqual(["muse", "openai", "anthropic", "gemini", "grok"]);
    expect(connectUi("fr").apiProviderFallbacks).toHaveLength(5);
    expect(connectUi("en").apiProviderHelp("grok")).toMatch(/xAI/);
    expect(connectUi("fr").apiProviderHelp("grok")).toMatch(/api\.x\.ai/);
  });

  it("keeps French out of the English ConnectUiCopy (leak test for #92)", () => {
    const en = connectUi("en");
    const fr = connectUi("fr");

    for (const key of Object.keys(en) as (keyof ConnectUiCopy)[]) {
      if (ALLOW_SAME_EN_FR.has(key)) continue;
      const enVal = materializeConnectUiValue(en[key]);
      const frVal = materializeConnectUiValue(fr[key]);
      expect(enVal, String(key)).not.toEqual(frVal);
    }

    const strings = collectConnectUiStrings(en);
    const blob = strings.join("\n");
    expect(blob).not.toMatch(/[àâçéèêëîïôûùüœ]/);
    // French typography puts a space before :;?! — check each string (not a joined blob).
    for (const text of strings) {
      expect(text).not.toMatch(/\s[:;?!]/);
    }
    expect(en.authorizeAllow).toBe("Authorize");
    expect(fr.authorizeAllow).toBe("Autoriser");
    expect(en.authorizeDoneTitle).toBe("Bot authorized");
    expect(en.authorizeRequestSuffix("127.0.0.1")).toMatch(/^ is asking to join the room/);
    expect(en.authorizeReconnectLabel).toMatch(/^Reconnect an existing bot/);
  });
});

/** Call helpers with the same dummy args so EN/FR comparisons stay aligned. */
function materializeConnectUiValue(value: unknown): unknown {
  if (typeof value === "function") {
    return (value as (a: string, b: number) => unknown)("x", 1);
  }
  return value;
}

/** Flatten every English string from ConnectUiCopy, including interpolated helpers. */
function collectConnectUiStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (typeof value === "function") {
    const result = materializeConnectUiValue(value);
    if (typeof result === "string") out.push(result);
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
