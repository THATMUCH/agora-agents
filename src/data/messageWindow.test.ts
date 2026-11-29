import { describe, expect, it } from "vitest";
import { MESSAGE_WINDOW, hasMoreOlderMessages, mergeOlderMessages, newestFirstToChronological, oldestMessageTs } from "./messageWindow";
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
    const queryResult = [...all].reverse().slice(0, MESSAGE_WINDOW); // ce que renvoie orderBy("ts", "desc") + limit(200)
    const shown = newestFirstToChronological(queryResult);
    expect(shown.length).toBe(200);
    expect(shown[0].id).toBe("m50");
    expect(shown.at(-1)?.id).toBe("m249"); // le tout dernier message est bien visible
  });
});

// تحميل الرسائل الأقدم: دمج صفحة سابقة مع المعروضة دون تكرار.
describe("chargement des messages plus anciens", () => {
  it("يدمج الصفحة الأقدم قبل الحالية بالترتيب الزمني", () => {
    const current = [msg("b", 20), msg("c", 30)];
    const olderPage = [msg("a", 10), msg("b", 20)];
    expect(mergeOlderMessages(current, olderPage).map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("لا يعدّل القائمتين الأصليتين", () => {
    const current = [msg("b", 20)];
    const olderPage = [msg("a", 10)];
    mergeOlderMessages(current, olderPage);
    expect(current.map((m) => m.id)).toEqual(["b"]);
    expect(olderPage.map((m) => m.id)).toEqual(["a"]);
  });

  it("صفحة كاملة تعني احتمال وجود أقدم، وصفحة ناقصة تعني الوصول إلى أول رسالة", () => {
    const fullPage = Array.from({ length: MESSAGE_WINDOW }, (_, i) => msg(`m${i}`, i));
    expect(hasMoreOlderMessages(fullPage)).toBe(true);
    expect(hasMoreOlderMessages(fullPage.slice(0, MESSAGE_WINDOW - 1))).toBe(false);
    expect(hasMoreOlderMessages([])).toBe(false);
  });

  it("أقدم طابع زمني هو الأصغر، وnull عند غياب الرسائل", () => {
    expect(oldestMessageTs([msg("b", 20), msg("a", 10), msg("c", 30)])).toBe(10);
    expect(oldestMessageTs([])).toBeNull();
  });

  it("صفحة أقدم من 50 رسالة تكمل غرفة من 250 رسالة حتى أول رسالة", () => {
    const all = Array.from({ length: 250 }, (_, i) => msg(`m${i}`, i));
    const latest = newestFirstToChronological([...all].reverse().slice(0, MESSAGE_WINDOW));
    const olderPage = newestFirstToChronological([...all].reverse().slice(MESSAGE_WINDOW));
    expect(olderPage.length).toBe(50);
    const merged = mergeOlderMessages(latest, olderPage);
    expect(merged.length).toBe(250);
    expect(merged[0].id).toBe("m0");
    expect(merged.at(-1)?.id).toBe("m249");
    expect(hasMoreOlderMessages(olderPage)).toBe(false);
  });
});
