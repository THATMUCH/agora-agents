import { clientGuides, mcpUrl, type ClientGuide } from "./connectGuides";
import { connectUi } from "./connectUi";
import { languageOf, resolveLanguage, currentLanguage, SUPPORTED_LANGUAGES, type UiLanguage } from "./uiLanguage";

export type RuntimeMode = "demo" | "local" | "cloud";
export type { UiLanguage };
export { SUPPORTED_LANGUAGES, resolveLanguage, currentLanguage };

/** Actions that call a server or wait on a live bot. Demo mode has neither. */
export const HOSTED_ACTIONS = ["wake", "sleep", "rename", "remove", "token", "test", "rest"] as const;
export type HostedAction = (typeof HOSTED_ACTIONS)[number];

const COPY: Record<UiLanguage, { banner: string; account: string; action: string }> = {
  en: {
    banner: "Demo mode: nothing is saved",
    account: "Demo mode",
    action: "This needs local or cloud mode.",
  },
  fr: {
    banner: "Mode démo : rien n'est enregistré",
    account: "Mode démo",
    action: "Il faut le mode local ou le mode cloud.",
  },
};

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
  if (mode === "demo") return { guides: null, explanation: connectUi(language).demoExplanation };
  return { guides: clientGuides(mcpUrl(origin), server, language), explanation: null };
}
