/**
 * Les règles des commandes proposées par les bots (docs/TERMINAL.md) : ce qui est refusé avant même d'être montré,
 * le dossier réel où une commande peut démarrer, l'environnement qu'elle reçoit et le texte qui peut repartir au bot.
 */
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { containsSecret } from "../../functions/src/guards.js";
import { revealText } from "../../src/data/approvals.js";

export const MAX_COMMAND_CHARS = 2000;
const MAX_PATH_CHARS = 1000;

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Vrai si le texte contient autre chose que ce qui se voit : saut de ligne, tabulation, sens d'écriture, largeur nulle… */
const hides = (text: string) => revealText(text, true).some((part) => part.mark);

/** Une seule ligne, rien de caché, aucun secret. Le texte accepté est exécuté tel quel : il n'est ni coupé ni nettoyé. */
export function checkCommand(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw.trim()) return refuse("La commande est vide.");
  if (raw.length > MAX_COMMAND_CHARS) return refuse(`Commande trop longue (${MAX_COMMAND_CHARS} caractères au plus).`);
  if (hides(raw)) return refuse("Refusé : une commande tient sur une ligne, sans tabulation ni caractère invisible.");
  if (containsSecret(raw)) return refuse("Refusé : la commande ressemble à un secret (clé, jeton).");
  return { ok: true, value: raw };
}

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};

/** Le chemin réel (liens suivis) d'un dossier existant, sans caractère caché. */
export function realFolder(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw || raw.length > MAX_PATH_CHARS || !isAbsolute(raw)) return refuse("Indique le chemin complet d'un dossier.");
  let real: string;
  try {
    real = realpathSync.native(raw);
    if (!statSync(real).isDirectory()) return refuse("Ce chemin n'est pas un dossier.");
  } catch {
    return refuse("Ce dossier n'existe pas ou n'est pas lisible.");
  }
  if (hides(raw) || hides(real)) return refuse("Refusé : le nom du dossier contient un caractère invisible.");
  return { ok: true, value: real };
}

/** Le dossier de travail demandé, à condition que son chemin réel soit dans le dossier autorisé. */
export function folderWithin(allowed: string, requested: unknown): Checked<string> {
  const folder = realFolder(requested);
  if (!folder.ok) return folder;
  return inside(allowed, folder.value) ? folder : refuse("Refusé : ce dossier est en dehors de celui autorisé pour ce bot.");
}

const KEPT = ["HOME", "USER", "LANG", "TMPDIR", "SHELL"];

/** Liste courte et fermée : aucune clé d'IA ni jeton du salon ne suit dans la commande. */
export function commandEnv(base: Record<string, string | undefined>, path: string): Record<string, string> {
  return { ...Object.fromEntries(KEPT.flatMap((name) => (base[name] ? [[name, base[name]!]] : []))), PATH: path };
}

/** Séquences de couleur et de contrôle d'un terminal. Chaque répétition s'arrête sur un jeu de caractères distinct. */
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S])/g;

export const plainOutput = (output: string) => output.replace(ANSI, "");

/** Ce qui peut partir au bot. Le filtre de secrets est un filet : il ne reconnaît que quelques formats connus. */
export function outputForBot(output: string): Checked<string> {
  const text = plainOutput(output);
  if (containsSecret(text)) return refuse("La sortie contient ce qui ressemble à un secret : elle n'est pas envoyée.");
  return { ok: true, value: text };
}
