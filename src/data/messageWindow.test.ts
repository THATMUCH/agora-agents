import { describe, expect, it } from "vitest";
import { hasMoreMessages, MESSAGE_WINDOW, newestFirstToChronological, nextMessageLimit, prependOlderMessages } from "./messageWindow";
import type { Message } from "../types";

const msg = (id: string, ts: number): Message => ({ id, authorId: "human", kind: "text", text: id, ts });

describe("fenêtre des messages affichés", () => {
  it("remet en ordre chronologique les messages reçus du plus récent au plus ancien", () => {
    const received = [msg("c", 30), msg("b", 20), msg("a", 10)]; // tri décroissant, comme la requête Firestore
    expect(newestFirstToChronological(received).map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("ne modifie pas la liste d'origine et accepte une liste vide", () => {
    const received = [msg("b", 2), msg("a", 1)];
    newestFirstToChronological(received);
    expect(received.map((m) => m.id)).toEqual(["b", "a"]);
    expect(newestFirstToChronological([])).toEqual([]);
  });

  it("la fenêtre garde les 200 plus récents : sur 250 messages, les 50 plus anciens sortent, les nouveaux restent", () => {
    const all = Array.from({ length: 250 }, (_, i) => msg(`m${i}`, i)); // du plus ancien au plus récent
    const queryResult = [...all].reverse().slice(0, MESSAGE_WINDOW); // ce que renvoie orderBy("ts","desc") + limit(200)
    const shown = newestFirstToChronological(queryResult);
    expect(shown.length).toBe(200);
    expect(shown[0].id).toBe("m50");
    expect(shown.at(-1)?.id).toBe("m249"); // le tout dernier message est bien visible
  });
});

describe("charger les messages plus anciens", () => {
  it("la fenêtre grandit d'une page à chaque clic", () => {
    expect(nextMessageLimit(MESSAGE_WINDOW)).toBe(MESSAGE_WINDOW * 2);
    expect(nextMessageLimit(nextMessageLimit(MESSAGE_WINDOW))).toBe(MESSAGE_WINDOW * 3);
  });

  it("une fenêtre pleine laisse penser qu'il y a plus ancien, une fenêtre incomplète non", () => {
    expect(hasMoreMessages(MESSAGE_WINDOW, MESSAGE_WINDOW)).toBe(true);
    expect(hasMoreMessages(MESSAGE_WINDOW - 1, MESSAGE_WINDOW)).toBe(false);
    expect(hasMoreMessages(0, MESSAGE_WINDOW)).toBe(false);
  });

  it("ajoute les plus anciens en tête, dans l'ordre, sans doublon et sans toucher aux listes d'origine", () => {
    const current = [msg("c", 30), msg("d", 40)];
    const older = [msg("a", 10), msg("b", 20), msg("c", 30)];
    expect(prependOlderMessages(current, older).map((m) => m.id)).toEqual(["a", "b", "c", "d"]);
    expect(current.map((m) => m.id)).toEqual(["c", "d"]);
    expect(older).toHaveLength(3);
  });

  it("un salon de 250 messages se charge page après page jusqu'au premier message", () => {
    const all = Array.from({ length: 250 }, (_, i) => msg(`m${i}`, i));
    let limit = MESSAGE_WINDOW;
    let shown = all.slice(-limit);
    expect(hasMoreMessages(shown.length, limit)).toBe(true);
    limit = nextMessageLimit(limit);
    shown = all.slice(-limit);
    expect(shown).toHaveLength(250);
    expect(hasMoreMessages(shown.length, limit)).toBe(false);
  });
});
