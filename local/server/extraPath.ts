/**
 * Extra folders the human added to the PATH of bot commands (docs/TERMINAL.md). Kept in memory only, like the rest of the
 * panel: nothing is written to disk, and only the panel (a human click and the system folder dialog) can change it.
 */
import { extraPathDir, type Checked } from "./terminalRules.js";

export const MAX_EXTRA_PATH_DIRS = 8;

export class ExtraPath {
  private dirs: string[] = [];

  list(): readonly string[] {
    return this.dirs;
  }

  add(raw: unknown): Checked<string> {
    const checked = extraPathDir(raw);
    if (!checked.ok) return checked;
    if (this.dirs.includes(checked.value)) return checked;
    if (this.dirs.length >= MAX_EXTRA_PATH_DIRS) return { ok: false, error: `Au plus ${MAX_EXTRA_PATH_DIRS} dossiers.` };
    this.dirs.push(checked.value);
    return checked;
  }

  /** By position in the list the panel shows: the page never sends a path. */
  remove(index: number): void {
    if (Number.isInteger(index) && index >= 0 && index < this.dirs.length) this.dirs.splice(index, 1);
  }
}
