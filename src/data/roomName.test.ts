import { describe, expect, it } from "vitest";
import { cleanRoomName, MAX_ROOM_NAME, prepareRoomCreation, roomNameError } from "./roomName";

describe("nom de salon", () => {
  it("nettoie les espaces et le # de tête", () => {
    expect(cleanRoomName("  #  dev.   Logiciel ")).toBe("dev. Logiciel");
  });

  it("tronque à la limite des règles Firestore", () => {
    expect(cleanRoomName("a".repeat(100))).toHaveLength(MAX_ROOM_NAME);
  });

  it("refuse un nom vide", () => {
    expect(roomNameError("   ")).toBe("Donne un nom au salon.");
    expect(roomNameError("#")).toBe("Donne un nom au salon.");
  });

  it("refuse le nom d'un autre salon, sans tenir compte de la casse", () => {
    expect(roomNameError("Dev. logiciel", ["Général", "dev. Logiciel"])).toBe("Un autre salon porte déjà ce nom.");
  });

  it("accepte un nom libre, ou son propre nom (absent des autres)", () => {
    expect(roomNameError("dev. Logiciel", ["Général"])).toBeNull();
  });
});

describe("création de salon", () => {
  it("refuse un doublon avec le même nettoyage que le renommage", () => {
    const others = ["Général", "dev. Logiciel"];
    expect(prepareRoomCreation("  # Dev.   logiciel ", others)).toEqual({
      ok: false,
      error: roomNameError("Dev. logiciel", others),
    });
    expect(prepareRoomCreation("DEV. LOGICIEL", others).ok).toBe(false);
  });

  it("accepte un nom libre et le range comme à l'enregistrement", () => {
    expect(prepareRoomCreation("  #  Bilan   du soir ", ["Général"])).toEqual({ ok: true, name: "Bilan du soir" });
  });

  it("refuse un nom vide avant tout appel au serveur", () => {
    expect(prepareRoomCreation("   #  ", ["Général"])).toEqual({ ok: false, error: "Donne un nom au salon." });
  });
});
