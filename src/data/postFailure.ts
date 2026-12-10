import { currentLanguage, resolveLanguage, type UiLanguage } from "./runtimeMode";
import { errorCode, messageForError } from "./userError";

const CLOCK_SKEW: Record<UiLanguage, string> = {
  en: "Your clock seems more than a minute off. Check the date and time on this device, then try again.",
  fr: "L'horloge de cet appareil a plus d'une minute de décalage. Vérifie la date et l'heure, puis réessaie.",
};

function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  return resolveLanguage({ query: language });
}

/**
 * Sentence for a failed human message write. Permission denied on create is
 * usually the ±60 s ts window (clock skew) or a non-human payload.
 */
export function messageForPostFailure(error: unknown, language?: string): string {
  const lang = languageOf(language);
  const code = errorCode(error);
  if (code === "permission-denied") return CLOCK_SKEW[lang];
  return messageForError(error, language);
}
