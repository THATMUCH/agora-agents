export type UiLanguage = "en" | "fr";

export const SUPPORTED_LANGUAGES = ["en", "fr"] as const;

function baseLanguage(raw: string | null | undefined): UiLanguage | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split("-")[0];
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(base) ? (base as UiLanguage) : null;
}

/** Query, then the choice saved by the project site, then the browser, then French (the rest of the UI). */
export function resolveLanguage(hints: { query?: string | null; stored?: string | null; locales?: readonly string[] | null }): UiLanguage {
  const candidates = [hints.query, hints.stored, ...(hints.locales ?? [])];
  for (const candidate of candidates) {
    const code = baseLanguage(candidate);
    if (code) return code;
  }
  return "fr";
}

export function currentLanguage(): UiLanguage {
  if (typeof window === "undefined") return "fr";
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem("agora-agents-lang");
  } catch {
    stored = null;
  }
  const locales = typeof navigator === "undefined" ? undefined : navigator.languages;
  return resolveLanguage({ query: new URLSearchParams(window.location.search).get("lang"), stored, locales });
}

/** Resolve an optional language argument the same way as other bilingual helpers. */
export function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  return resolveLanguage({ query: language });
}
