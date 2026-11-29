// Remplace `functions/src/admin.ts` dans la version locale (voir local/build.mjs) : même nom, base SQLite.
import type { DocDb } from "./db.js";

let current: DocDb | null = null;

export function useDatabase(db: DocDb | null) {
  current = db;
}

export function adminDb(): DocDb {
  if (!current) throw new Error("Base locale non ouverte.");
  return current;
}
