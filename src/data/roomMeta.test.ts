import { describe, expect, it } from "vitest";
import { cleanRoomMeta, MAX_DESCRIPTION, MAX_PROJECT, MAX_TAG, metaFromData, roomSubtitle } from "./roomMeta";

describe("description, tag and project of a room", () => {
  it("cleaning: one line, collapsed spaces, tag lowercased, bounds", () => {
    expect(cleanRoomMeta({ description: "  Salon   de\ndéveloppement ", tag: " Tests ", project: "  Acme/App  " })).toEqual({
      description: "Salon de développement",
      tag: "tests",
      project: "Acme/App",
    });
    expect(cleanRoomMeta({ description: "x".repeat(500), tag: "y".repeat(80), project: "z".repeat(500) })).toEqual({
      description: "x".repeat(MAX_DESCRIPTION),
      tag: "y".repeat(MAX_TAG),
      project: "z".repeat(MAX_PROJECT),
    });
    expect(cleanRoomMeta({})).toEqual({ description: "", tag: "", project: "" });
  });

  it("reading a stored room without these fields or with broken ones never throws", () => {
    expect(metaFromData(undefined)).toEqual({ description: "", tag: "", project: "" });
    expect(metaFromData({ description: 42, tag: null, project: true })).toEqual({ description: "", tag: "", project: "" });
    expect(metaFromData({ description: "Tests de conversation", tag: "tests", project: "acme/app" })).toEqual({
      description: "Tests de conversation",
      tag: "tests",
      project: "acme/app",
    });
  });

  it("subtitle: optional project + description + bot count (agreement), Maestro always present", () => {
    expect(roomSubtitle("Salon de développement", 3)).toBe("Salon de développement · 3 bots et Maestro");
    expect(roomSubtitle("Salon de développement", 1)).toBe("Salon de développement · 1 bot et Maestro");
    expect(roomSubtitle("", 2)).toBe("2 bots et Maestro");
    expect(roomSubtitle("Tests", 0)).toBe("Tests · aucun bot · Maestro");
    expect(roomSubtitle("Ship v1", 2, "Maestro", "acme/mobile")).toBe("acme/mobile · Ship v1 · 2 bots et Maestro");
    expect(roomSubtitle("", 1, "Maestro", "acme/mobile")).toBe("acme/mobile · 1 bot et Maestro");
  });
});
