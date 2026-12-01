import { containsSecret } from "../../functions/src/guards.js";
import { currentLanguage, resolveLanguage, type UiLanguage } from "./runtimeMode";

/**
 * One map from an error code to a sentence someone can act on.
 * The raw code is logged, never shown. Unknown codes use the generic sentence.
 */
const SENTENCES: Record<UiLanguage, Record<string, string>> = {
  en: {
    internal: "The room could not finish this. Try again in a moment.",
    unknown: "The room could not finish this. Try again in a moment.",
    unavailable: "The room is unreachable. Check your connection, then try again.",
    "deadline-exceeded": "The room took too long to answer. Try again.",
    unauthenticated: "You are not signed in. Sign in, then try again.",
    "permission-denied": "You are not allowed to do that.",
    "not-found": "That could not be found.",
    "failed-precondition": "That cannot be done right now. Check, then try again.",
    "invalid-argument": "That request was not accepted. Check the details, then try again.",
    "resource-exhausted": "Too many requests. Wait a moment, then try again.",
    "already-exists": "That already exists. Choose something else.",
    aborted: "The action was interrupted. Try again.",
    "out-of-range": "A value is out of range. Check it, then try again.",
    unimplemented: "That action is not available here.",
    "data-loss": "The room could not store this. Try again.",
    cancelled: "The action was cancelled.",
    "invalid-credential": "The email or password is wrong.",
    "email-already-in-use": "An account already uses this email. Sign in.",
    "weak-password": "The password is too short (6 characters minimum).",
    "invalid-email": "That email is not valid.",
    "too-many-requests": "Too many attempts. Wait a moment, then try again.",
    "operation-not-allowed": "Email sign-in is not enabled.",
  },
  fr: {
    internal: "Le salon n'a pas pu finir ça. Réessaie dans un instant.",
    unknown: "Le salon n'a pas pu finir ça. Réessaie dans un instant.",
    unavailable: "Le salon est injoignable. Vérifie ta connexion, puis réessaie.",
    "deadline-exceeded": "Le salon a mis trop de temps à répondre. Réessaie.",
    unauthenticated: "Tu n'es pas connecté. Connecte-toi, puis réessaie.",
    "permission-denied": "Tu n'as pas le droit de faire ça.",
    "not-found": "Cet élément est introuvable.",
    "failed-precondition": "Ce n'est pas possible pour le moment. Vérifie, puis réessaie.",
    "invalid-argument": "Cette demande n'a pas été acceptée. Vérifie les informations, puis réessaie.",
    "resource-exhausted": "Trop de demandes. Attends un peu, puis réessaie.",
    "already-exists": "Ça existe déjà. Choisis autre chose.",
    aborted: "L'action a été interrompue. Réessaie.",
    "out-of-range": "Une valeur est hors limites. Vérifie, puis réessaie.",
    unimplemented: "Cette action n'est pas disponible ici.",
    "data-loss": "Le salon n'a pas pu enregistrer ça. Réessaie.",
    cancelled: "L'action a été annulée.",
    "invalid-credential": "Mail ou mot de passe incorrect.",
    "email-already-in-use": "Un compte existe déjà avec ce mail : connecte-toi.",
    "weak-password": "Mot de passe trop court (6 caractères minimum).",
    "invalid-email": "Ce mail n'est pas valide.",
    "too-many-requests": "Trop d'essais. Attends un peu puis réessaie.",
    "operation-not-allowed": "La connexion par mail n'est pas activée dans Firebase.",
  },
};

const FALLBACK: Record<UiLanguage, string> = {
  en: "That did not work. Try again.",
  fr: "Ça n'a pas abouti. Réessaie.",
};

/** Same sentence as a bad password: the account lookup does not say which field was wrong. */
const ALIAS: Record<string, string> = {
  "wrong-password": "invalid-credential",
  "user-not-found": "invalid-credential",
};

const CODE_TOKEN = /^[a-z][a-z0-9-]*$/;

/** These codes often carry a sentence the server wrote for the screen. The mapped sentence is only the fallback. */
const SERVER_MESSAGE_CODES = new Set(["invalid-argument", "already-exists", "failed-precondition", "resource-exhausted", "permission-denied"]);

function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  return resolveLanguage({ query: language });
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "";
}

function normalizeCode(raw: string): string {
  const text = raw.trim().toLowerCase();
  const slash = text.lastIndexOf("/");
  const code = (slash >= 0 ? text.slice(slash + 1) : text).trim();
  return CODE_TOKEN.test(code) ? code : "";
}

/** `internal [0]` and `Failed: internal [0]`: the word before the status bracket. Linear on the message. */
function codeFromMessage(message: string): string {
  const text = message.trim();
  const match = / \[(\d+)\]$/.exec(text);
  if (!match) return "";
  const head = text.slice(0, match.index);
  const cut = Math.max(head.lastIndexOf(" "), head.lastIndexOf(":"));
  const token = head.slice(cut + 1).trim().toLowerCase();
  return CODE_TOKEN.test(token) ? token : "";
}

/** Firebase-style `functions/internal` or `auth/invalid-credential`, else a code written into the message. */
export function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    const fromField = normalizeCode(error.code);
    if (fromField) return fromField;
  }
  return codeFromMessage(errorText(error));
}

function knownSentence(text: string): boolean {
  if (!text) return false;
  for (const lang of ["en", "fr"] as const) {
    if (text === FALLBACK[lang]) return true;
    for (const sentence of Object.values(SENTENCES[lang])) {
      if (sentence === text) return true;
    }
  }
  return false;
}

/** A sentence this app already wrote. Anything that looks like a code, a stack, or a secret is dropped. */
function plainSentence(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 200 || !trimmed.includes(" ")) return null;
  if (CODE_TOKEN.test(trimmed.toLowerCase()) || codeFromMessage(trimmed)) return null;
  if (containsSecret(trimmed)) return null;
  if (/[\[\]{}<>]|\n|https?:\/\//i.test(trimmed)) return null;
  if (/\b(socket|econn|undefined|null|stack|exception|internal|grpc|firebaseerror|failed)\b/i.test(trimmed)) return null;
  return trimmed;
}

function sentenceFor(code: string, language: UiLanguage): string | null {
  return SENTENCES[language][ALIAS[code] ?? code] ?? null;
}

/** Drop the HTTP status the client SDK appends (` [400]`, ` [409]`). The sentence itself stays. */
function withoutStatus(message: string): string {
  return message.replace(/ \[(\d+)\]$/, "");
}

/** The sentence to show. Does not log. */
export function messageForError(error: unknown, language?: string): string {
  const lang = languageOf(language);
  const code = errorCode(error);
  const text = errorText(error).trim();
  if (code && SERVER_MESSAGE_CODES.has(ALIAS[code] ?? code)) {
    const sentence = plainSentence(withoutStatus(text));
    if (sentence) return sentence;
  }
  if (code) return sentenceFor(code, lang) ?? FALLBACK[lang];
  if (knownSentence(text)) return text;
  return plainSentence(text) ?? FALLBACK[lang];
}

/** Same sentence as `messageForError`, and the raw code goes to the console only. */
export function userErrorMessage(error: unknown, language?: string): string {
  const code = errorCode(error);
  const text = errorText(error).trim();
  if (code) console.error(code);
  else if (!knownSentence(text) && !plainSentence(text)) console.error("unknown");
  return messageForError(error, language);
}
