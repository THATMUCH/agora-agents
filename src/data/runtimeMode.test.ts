import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { connectOffer, demoAccountLabel, demoBanner, hostedAction, HOSTED_ACTIONS, resolveLanguage, runtimeMode } from "./runtimeMode";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string; label: string }[];

describe("runtime mode", () => {
  it("is demo unless Firestore or the local app is on", () => {
    expect(runtimeMode({})).toBe("demo");
    expect(runtimeMode({ VITE_USE_FIRESTORE: "false" })).toBe("demo");
    expect(runtimeMode({ VITE_LOCAL: "true", VITE_USE_FIRESTORE: "true" })).toBe("local");
    expect(runtimeMode({ VITE_USE_FIRESTORE: "true" })).toBe("cloud");
  });
});

describe("demo banner", () => {
  it("is shown only in demo mode", () => {
    expect(demoBanner("demo", "en")).toBe("Demo mode: nothing is saved");
    expect(demoBanner("local", "en")).toBeNull();
    expect(demoBanner("cloud", "en")).toBeNull();
    expect(demoBanner("local", "fr")).toBeNull();
    expect(demoBanner("cloud", "fr")).toBeNull();
  });

  it("has a non-empty sentence in every supported language", () => {
    expect(languages.map((item) => item.code).sort()).toEqual(["en", "fr"]);
    for (const item of languages) {
      const text = demoBanner("demo", item.code);
      expect(text && text.trim().length).toBeGreaterThan(0);
      expect(demoAccountLabel("demo", item.code)).toBeTruthy();
      expect(demoAccountLabel("local", item.code)).toBeNull();
      expect(demoAccountLabel("cloud", item.code)).toBeNull();
    }
  });

  it("falls back to French, the language of the rest of the interface", () => {
    expect(resolveLanguage({})).toBe("fr");
    expect(resolveLanguage({ locales: ["de-DE", "en-US"] })).toBe("en");
    expect(resolveLanguage({ query: "fr", locales: ["en"] })).toBe("fr");
    expect(resolveLanguage({ stored: "en", locales: ["fr-FR"] })).toBe("en");
    expect(demoBanner("demo", "de")).toBe(demoBanner("demo", "fr"));
  });
});

describe("actions that need a real room", () => {
  it("disables wake, sleep, rename, remove, token and test in demo mode only", () => {
    expect(HOSTED_ACTIONS).toEqual(expect.arrayContaining(["wake", "sleep", "rename", "remove", "token", "test"]));
    for (const action of HOSTED_ACTIONS) {
      const demo = hostedAction("demo", action, "en");
      expect(demo.enabled).toBe(false);
      if (!demo.enabled) expect(demo.reason.toLowerCase()).toMatch(/local|cloud/);
      expect(hostedAction("local", action, "fr").enabled).toBe(true);
      expect(hostedAction("cloud", action, "en").enabled).toBe(true);
    }
  });

  it("explains the block in every supported language", () => {
    for (const item of languages) {
      const blocked = hostedAction("demo", "wake", item.code);
      expect(blocked.enabled).toBe(false);
      if (!blocked.enabled) expect(blocked.reason.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("connect a bot", () => {
  it("does not show a dead MCP URL in demo mode", () => {
    const offer = connectOffer("demo", "http://localhost:5174", "en");
    const dumped = JSON.stringify(offer);
    expect(offer.guides).toBeNull();
    expect(offer.explanation).toBeTruthy();
    expect(dumped).not.toContain("5174");
    expect(dumped).not.toContain("localhost");
    expect(dumped).not.toContain("/mcp");
  });

  it("keeps the server URL in local and cloud mode", () => {
    const local = connectOffer("local", "http://127.0.0.1:4517", "fr", "agora-local");
    expect(local.explanation).toBeNull();
    expect(local.guides?.[0].commands[0]).toContain("http://127.0.0.1:4517/mcp");
    expect(local.guides?.[0].commands[0]).toContain("agora-local");
    const cloud = connectOffer("cloud", "https://room.example", "en");
    expect(cloud.guides?.[0].commands[0]).toContain("https://room.example/mcp");
  });
});
