import type { Message } from "../types";

/** Nombre de messages gardés à l'écran : les plus récents du salon. */
export const MESSAGE_WINDOW = 200;

/**
 * Firestore renvoie les messages du plus récent au plus ancien (tri décroissant, limité à MESSAGE_WINDOW) ;
 * l'interface les veut dans l'ordre chronologique. À égalité de date, l'ordre d'origine est conservé.
 */
export function newestFirstToChronological(messages: Message[]): Message[] {
  return [...messages].reverse();
}

// دمج صفحة أقدم مع الرسائل المعروضة: إزالة التكرار حسب المعرف، ثم ترتيب
// زمني تصاعدي. الترتيب مستقر، فعند تساوي الطابع الزمني تبقى رسائل الصفحة
// الأقدم قبل الرسائل الحالية، لأنها أقدم منها.
export function mergeOlderMessages(current: Message[], olderPage: Message[]): Message[] {
  const seen = new Set<string>();
  const merged: Message[] = [];
  for (const message of [...olderPage, ...current]) {
    if (!seen.has(message.id)) {
      seen.add(message.id);
      merged.push(message);
    }
  }
  return merged.sort((a, b) => a.ts - b.ts);
}

// صفحة كاملة تعني أنه قد توجد صفحات أقدم؛ صفحة ناقصة تعني الوصول إلى أول رسالة.
export function hasMoreOlderMessages(page: Message[]): boolean {
  return page.length >= MESSAGE_WINDOW;
}

// أقدم طابع زمني بين الرسائل المعروضة، وهو مؤشر الصفحة السابقة في Firestore.
export function oldestMessageTs(messages: Message[]): number | null {
  if (messages.length === 0) return null;
  return Math.min(...messages.map((message) => message.ts));
}
