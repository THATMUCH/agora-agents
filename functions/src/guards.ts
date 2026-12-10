/** Règle du salon : aucun secret dans le salon (ni mot de passe, ni code, ni clé). */
const SECRET_PATTERNS: RegExp[] = [
  /LLM_\d{6,}_[\w-]{10,}/, // clé Muse / Model API
  /AIza[0-9A-Za-z_-]{30,}/, // clé Google
  /\bsk-[A-Za-z0-9_-]{20,}/, // clés de type OpenAI / Anthropic
  /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/, // jetons GitHub
  /\bAKIA[0-9A-Z]{16}\b/, // clé d'accès AWS
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsa[bcr]_[0-9a-f]{32,}\b/, // jeton, code ou renouvellement de connexion d'un bot
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((p) => p.test(text));
}

export const MAX_POST_CHARS = 2000;

export type Checked = { ok: true; text: string } | { ok: false; error: string };

/** Nettoie et valide un texte qu'un bot veut écrire dans le salon. */
export function checkOutgoing(raw: string): Checked {
  const text = raw.trim();
  if (!text) return { ok: false, error: "Message vide." };
  if (text.length > MAX_POST_CHARS) return { ok: false, error: `Message trop long (max ${MAX_POST_CHARS} caractères).` };
  if (containsSecret(text)) return { ok: false, error: "Refusé : le message ressemble à un secret (clé, jeton). Aucun secret dans le salon." };
  return { ok: true, text };
}

export const CHIP_KINDS = ["file", "branch", "check", "delegation", "memory"] as const;
export type ChipKind = (typeof CHIP_KINDS)[number];
export interface Chip {
  kind: ChipKind;
  label: string;
}
const MAX_CHIPS = 5;
const MAX_CHIP_LABEL = 80;

/** Étiquettes d'actions jointes à une réponse de bot (fichier modifié, branche, tests…) : types connus, textes courts, sans secret. */
export function cleanChips(raw: unknown): Chip[] {
  if (!Array.isArray(raw)) return [];
  const out: Chip[] = [];
  for (const c of raw) {
    const kind = (c as Chip | null)?.kind as ChipKind;
    const label = typeof (c as Chip | null)?.label === "string" ? (c as Chip).label.trim().replace(/\s+/g, " ").slice(0, MAX_CHIP_LABEL) : "";
    if (!label || !CHIP_KINDS.includes(kind) || containsSecret(label)) continue;
    out.push({ kind, label });
    if (out.length === MAX_CHIPS) break;
  }
  return out;
}

export const MAX_DETAIL_CHARS = 4000;

export type CleanDetail = { ok: true; text: string | null } | { ok: false; error: string };

/**
 * « Détail du tour » joint par un bot à sa réponse (journal technique, fichiers touchés) : texte plus long que le message,
 * retours à la ligne conservés (3 lignes vides au plus), 4000 caractères au plus, jamais de secret. Vide = pas de détail.
 */
export function cleanDetail(raw: unknown): CleanDetail {
  if (raw === undefined || raw === null) return { ok: true, text: null };
  if (typeof raw !== "string") return { ok: false, error: "Le détail doit être un texte." };
  const text = raw.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
  if (!text) return { ok: true, text: null };
  if (text.length > MAX_DETAIL_CHARS) return { ok: false, error: `Détail trop long (${MAX_DETAIL_CHARS} caractères au plus).` };
  if (containsSecret(text)) return { ok: false, error: "Refusé : le détail ressemble à un secret (clé, jeton). Aucun secret dans le salon." };
  return { ok: true, text };
}
