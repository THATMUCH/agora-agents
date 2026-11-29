import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { errorCode, messageForError, userErrorMessage } from "./userError";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string }[];

const SECRET = "sk-" + "a".repeat(24);

describe("error code mapping", () => {
  it("turns internal [0] into a plain sentence and keeps the code out of it", () => {
    for (const error of [
      Object.assign(new Error("internal [0]"), { code: "functions/internal" }),
      new Error("internal [0]"),
      new Error("Failed: internal [0]"),
      new Error("Échec : internal [0]"),
    ]) {
      const text = messageForError(error, "en");
      expect(text).not.toMatch(/internal/i);
      expect(text).not.toContain("[0]");
      expect(text).not.toContain("Failed");
      expect(text.endsWith(".")).toBe(true);
    }
    expect(errorCode(Object.assign(new Error("internal [0]"), { code: "functions/internal" }))).toBe("internal");
    expect(errorCode(new Error("internal [0]"))).toBe("internal");
  });

  it("uses one sentence per known code, in every supported language", () => {
    const codes = ["internal", "unavailable", "unauthenticated", "permission-denied", "not-found", "failed-precondition", "invalid-argument", "resource-exhausted", "invalid-credential", "email-already-in-use"];
    for (const lang of languages.map((item) => item.code)) {
      const seen = new Set<string>();
      for (const code of codes) {
        const text = messageForError({ code: `functions/${code}` }, lang);
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).not.toContain(code);
        expect(text).not.toMatch(/\[\d+\]/);
        seen.add(text);
      }
      expect(seen.size).toBe(codes.length);
      expect(messageForError({ code: "auth/wrong-password" }, lang)).toBe(messageForError({ code: "auth/invalid-credential" }, lang));
      expect(messageForError({ code: "auth/user-not-found" }, lang)).toBe(messageForError({ code: "auth/invalid-credential" }, lang));
    }
  });

  it("keeps a plain server sentence for the codes that explain the refusal", () => {
    expect(messageForError({ code: "functions/invalid-argument", message: "Donne un nom au bot (2 caractères minimum)." }, "fr")).toBe("Donne un nom au bot (2 caractères minimum).");
    expect(messageForError({ code: "functions/invalid-argument", message: "Seul context.md se réécrit ici. [400]" }, "en")).toBe("Seul context.md se réécrit ici.");
    expect(messageForError({ code: "functions/already-exists", message: "Un autre salon porte déjà ce nom. [409]" }, "fr")).toBe("Un autre salon porte déjà ce nom.");
    expect(messageForError({ code: "functions/failed-precondition", message: "Expression cron invalide." }, "fr")).toBe("Expression cron invalide.");
    expect(messageForError({ code: "functions/resource-exhausted", message: "Trop de créations pour cette heure." }, "en")).toBe("Trop de créations pour cette heure.");
    expect(messageForError({ code: "functions/permission-denied", message: "Ce compte n'est pas autorisé sur cette instance." }, "en")).toBe("Ce compte n'est pas autorisé sur cette instance.");
    expect(messageForError({ code: "functions/internal", message: "Donne un nom au bot (2 caractères minimum)." }, "en")).not.toContain("Donne un nom");
  });

  it("uses the code sentence when the server text is only a raw code", () => {
    expect(messageForError({ code: "functions/invalid-argument", message: "invalid-argument" }, "en")).toBe(messageForError({ code: "functions/invalid-argument" }, "en"));
    expect(messageForError({ code: "functions/failed-precondition", message: "failed-precondition [400]" }, "fr")).toBe(messageForError({ code: "functions/failed-precondition" }, "fr"));
    const raw = messageForError({ code: "functions/already-exists", message: "already-exists [409]" }, "en");
    expect(raw).toBe(messageForError({ code: "functions/already-exists" }, "en"));
    expect(raw).not.toContain("already-exists");
    expect(raw).not.toContain("[409]");
    expect(messageForError({ code: "functions/failed-precondition" }, "fr")).not.toMatch(/attente/);
    expect(messageForError({ code: "functions/permission-denied" }, "fr")).not.toMatch(/membre du salon|répondre/);
    expect(messageForError({ code: "functions/unauthenticated" }, "fr")).not.toMatch(/répondre/);
    expect(messageForError({ code: "functions/not-found" }, "fr")).not.toMatch(/demande/);
    expect(messageForError({ code: "functions/failed-precondition" }, "en")).not.toMatch(/waiting/i);
    expect(messageForError({ code: "functions/permission-denied" }, "en")).not.toMatch(/member of the room/i);
  });

  it("keeps a short sentence written for the screen when it has no code", () => {
    expect(messageForError(new Error("Donne un nom au salon."), "en")).toBe("Donne un nom au salon.");
    expect(messageForError(new Error("internal"), "en")).toBe("That did not work. Try again.");
  });

  it("falls back to a generic sentence for an unknown code and never echoes the raw text", () => {
    const error = new Error(`socket hang up ${SECRET}`);
    expect(messageForError(error, "en")).toBe("That did not work. Try again.");
    expect(messageForError(error, "fr")).toBe("Ça n'a pas abouti. Réessaie.");
    expect(messageForError({ code: "functions/not-a-real-code", message: SECRET }, "en")).toBe("That did not work. Try again.");
    expect(messageForError(error, "en")).not.toContain(SECRET);
    expect(messageForError(error, "en")).not.toContain("socket");
  });

  it("logs only the code, never the message or a secret", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const text = userErrorMessage(Object.assign(new Error(`internal [0] ${SECRET}`), { code: "functions/internal" }), "fr");
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("internal");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0][0])).toBe("internal");
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
      spy.mockClear();
      userErrorMessage(new Error(`boom ${SECRET}`), "en");
      expect(String(spy.mock.calls[0][0])).toBe("unknown");
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
      spy.mockClear();
      const coded = userErrorMessage(Object.assign(new Error(`Refusé ${SECRET}`), { code: "functions/permission-denied" }), "en");
      expect(coded).not.toContain(SECRET);
      expect(coded).not.toContain("sk-");
      expect(String(spy.mock.calls[0][0])).toBe("permission-denied");
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    } finally {
      spy.mockRestore();
    }
  });
});
