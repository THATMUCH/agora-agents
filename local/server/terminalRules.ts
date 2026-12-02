/**
 * Rules for bot-proposed commands (docs/TERMINAL.md): refuse before display, resolve the real
 * working folder, build a sanitized environment, and scrub text that may return to the bot.
 */
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { containsSecret } from "../../functions/src/guards.js";
import { revealText } from "../../src/data/approvals.js";
import {
  commandEnv as buildCommandEnv,
  escapeCommandText,
  isUnsafeWorkspace,
  pathInside,
  plainSafeOutput,
  sanitizePath,
} from "../../functions/src/terminalSecurity.js";

/** ANSI and OSC sequences (linear alternatives; no nested backtracking). */
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S])/g;

export const MAX_COMMAND_CHARS = 2000;
const MAX_PATH_CHARS = 1000;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** True when the text hides something: newline, tab, bidi, zero-width… */
const hides = (text: string) => revealText(text, true).some((part) => part.mark);

/** One line, nothing hidden, no secret. Accepted text runs as-is: it is neither trimmed nor rewritten. */
export function checkCommand(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw.trim()) return refuse("La commande est vide.");
  if (raw.length > MAX_COMMAND_CHARS) return refuse(`Commande trop longue (${MAX_COMMAND_CHARS} caractères au plus).`);
  if (hides(raw)) return refuse("Refusé : une commande tient sur une ligne, sans tabulation ni caractère invisible.");
  if (containsSecret(raw)) return refuse("Refusé : la commande ressemble à un secret (clé, jeton).");
  return { ok: true, value: raw };
}

/** Real path (symlinks followed) of an existing directory, with no hidden characters. Never `/`. */
export function realFolder(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw || raw.length > MAX_PATH_CHARS || !isAbsolute(raw)) return refuse("Indique le chemin complet d'un dossier.");
  let real: string;
  try {
    real = realpathSync.native(raw);
    if (!statSync(real).isDirectory()) return refuse("Ce chemin n'est pas un dossier.");
  } catch {
    return refuse("Ce dossier n'existe pas ou n'est pas lisible.");
  }
  if (isUnsafeWorkspace(real)) return refuse("Refusé : ce dossier n'est pas un espace de travail sûr.");
  if (hides(raw) || hides(real)) return refuse("Refusé : le nom du dossier contient un caractère invisible.");
  return { ok: true, value: real };
}

/**
 * Requested working directory, if its real path stays inside the allowed folder.
 * `requested` may be omitted, null, or empty: then the allowed folder itself is used.
 */
export function folderWithin(allowed: string, requested: unknown): Checked<string> {
  if (isUnsafeWorkspace(allowed)) return refuse("Refusé : ce dossier n'est pas un espace de travail sûr.");
  if (requested === undefined || requested === null || requested === "") {
    return { ok: true, value: allowed };
  }
  const folder = realFolder(requested);
  if (!folder.ok) return folder;
  return pathInside(allowed, folder.value) ? folder : refuse("Refusé : ce dossier est en dehors de celui autorisé pour ce bot.");
}

/**
 * An extra PATH folder the human chose (docs/TERMINAL.md): a real, existing directory that only its owner (or root)
 * can change. A folder other accounts can write into would let them plant a program that a bot command then runs.
 */
export function extraPathDir(raw: unknown): Checked<string> {
  const folder = realFolder(raw);
  if (!folder.ok) return folder;
  const info = statSync(folder.value);
  if (info.mode & 0o022) return refuse("Refusé : d'autres comptes peuvent modifier ce dossier.");
  const me = process.getuid?.();
  if (me !== undefined && info.uid !== me && info.uid !== 0) return refuse("Refusé : ce dossier appartient à un autre compte.");
  return { ok: true, value: folder.value };
}

/** Short closed list: no AI key and no room token follow into the command. PATH is sanitized, then the human's extra folders (checked again now) are appended. */
export function commandEnv(base: Record<string, string | undefined>, path: string, extra: readonly string[] = []): Record<string, string> {
  const env = buildCommandEnv(base, path);
  const dirs = env.PATH.split(":");
  for (const dir of extra) {
    const checked = extraPathDir(dir);
    if (checked.ok && !dirs.includes(checked.value)) dirs.push(checked.value);
  }
  env.PATH = dirs.join(":");
  return env;
}

/** Strip terminal color / control sequences. Keeps newlines for a useful shared result. */
export const plainOutput = (output: string) => output.replace(ANSI, "");

/** For the panel, JSON, and logs: strip ANSI then escape leftover controls and `\u` forms. */
export const safeOutput = (output: string) => plainSafeOutput(output);

/** Escape command text for UI / JSON / logs without stripping (proposal is already one visible line). */
export { escapeCommandText };

/** What may go back to the bot. Secret detection is a net: it only knows a few formats. */
export function outputForBot(output: string): Checked<string> {
  const text = plainOutput(output);
  if (containsSecret(text)) return refuse("La sortie contient ce qui ressemble à un secret : elle n'est pas envoyée.");
  return { ok: true, value: text };
}

export { sanitizePath };
