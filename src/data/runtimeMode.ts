import { clientGuides, mcpUrl, type ClientGuide } from "./connectGuides";

export type RuntimeMode = "demo" | "local" | "cloud";
export type UiLanguage = "en" | "fr";

export const SUPPORTED_LANGUAGES = ["en", "fr"] as const;

/** Actions that call a server or wait on a live bot. Demo mode has neither. */
export const HOSTED_ACTIONS = ["wake", "sleep", "rename", "remove", "token", "test", "rest"] as const;
export type HostedAction = (typeof HOSTED_ACTIONS)[number];

const COPY: Record<UiLanguage, { banner: string; account: string; action: string; connect: string }> = {
  en: {
    banner: "Demo mode: nothing is saved",
    account: "Demo mode",
    action: "This needs local or cloud mode.",
    connect: "Connecting a bot needs local or cloud mode. Demo mode has no server.",
  },
  fr: {
    banner: "Mode démo : rien n'est enregistré",
    account: "Mode démo",
    action: "Il faut le mode local ou le mode cloud.",
    connect: "Brancher un bot demande le mode local ou le mode cloud. Le mode démo n'a pas de serveur.",
  },
};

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

function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  return resolveLanguage({ query: language });
}

/**
 * Local wins when both flags are set: the desktop build defines Firestore and local together.
 * Demo is the default (`npm run dev` with no flags).
 */
export function runtimeMode(env?: { VITE_USE_FIRESTORE?: string; VITE_LOCAL?: string }): RuntimeMode {
  const flags = env ?? { VITE_USE_FIRESTORE: import.meta.env.VITE_USE_FIRESTORE, VITE_LOCAL: import.meta.env.VITE_LOCAL };
  if (flags.VITE_LOCAL === "true") return "local";
  if (flags.VITE_USE_FIRESTORE === "true") return "cloud";
  return "demo";
}

/** Full banner sentence, or null outside demo mode. There is no dismiss. */
export function demoBanner(mode: RuntimeMode, language?: string): string | null {
  if (mode !== "demo") return null;
  return COPY[languageOf(language)].banner;
}

/** Short label under the person's name. Null outside demo mode, where the account line stays as it is. */
export function demoAccountLabel(mode: RuntimeMode, language?: string): string | null {
  if (mode !== "demo") return null;
  return COPY[languageOf(language)].account;
}

export function hostedAction(mode: RuntimeMode, _action: HostedAction, language?: string): { enabled: true } | { enabled: false; reason: string } {
  if (mode !== "demo") return { enabled: true };
  return { enabled: false, reason: COPY[languageOf(language)].action };
}

export interface ConnectOffer {
  /** Null in demo mode so no command can show a server URL. */
  guides: ClientGuide[] | null;
  explanation: string | null;
}

/** Demo mode returns no guide and no URL. Local and cloud keep the real MCP address. */
export function connectOffer(mode: RuntimeMode, origin: string, language?: string, server?: string): ConnectOffer {
  if (mode === "demo") return { guides: null, explanation: COPY[languageOf(language)].connect };
  return { guides: clientGuides(mcpUrl(origin), server), explanation: null };
}
