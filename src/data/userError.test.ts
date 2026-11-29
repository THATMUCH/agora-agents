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
    } finally {
      spy.mockRestore();
    }
  });
});
