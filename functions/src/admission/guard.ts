import { HttpsError } from "firebase-functions/v2/https";
import { adminDb } from "../admin.js";
import { documentLedger, type CounterDb } from "./ledger.js";
import { allowRoomAdmission, type AdmissionKind } from "./limit.js";

/** Rooms a member may create in one window, after the room prepared at first sign-in. */
export const DEFAULT_ROOM_ADMISSION_BUDGET = 30;
/** New bots a member may admit in one window. Reconnecting a bot does not count. */
export const DEFAULT_BOT_ADMISSION_BUDGET = 20;
/** One hour. */
export const DEFAULT_ADMISSION_WINDOW_MS = 60 * 60 * 1000;

const MESSAGES: Record<AdmissionKind, string> = {
  room: "Trop de salons ouverts sur cette période. Réessaie un peu plus tard.",
  bot: "Trop de bots admis sur cette période. Réessaie un peu plus tard.",
};

function configured(name: string, fallback: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) return fallback;
  return value;
}

export function admissionBudget(kind: AdmissionKind): number {
  return kind === "room" ? configured("ROOM_ADMISSION_BUDGET", DEFAULT_ROOM_ADMISSION_BUDGET, 10_000) : configured("BOT_ADMISSION_BUDGET", DEFAULT_BOT_ADMISSION_BUDGET, 10_000);
}

export function admissionWindowMs(): number {
  return configured("ADMISSION_WINDOW_MS", DEFAULT_ADMISSION_WINDOW_MS, 7 * 24 * 60 * 60 * 1000);
}

/**
 * Charge one admission for this member. Throws `resource-exhausted` when the
 * window is full. The same function runs on Firebase and in local mode: both
 * expose `adminDb()`.
 */
export async function assertCanAdmit(kind: AdmissionKind, ownerUid: string, now = Date.now(), db: CounterDb = adminDb() as unknown as CounterDb): Promise<void> {
  if (!ownerUid.trim()) throw new HttpsError("permission-denied", "Connexion requise.");
  const allowed = await allowRoomAdmission({
    ledger: documentLedger(db),
    bucket: `${kind}:${ownerUid}`,
    budget: admissionBudget(kind),
    windowMs: admissionWindowMs(),
    now,
  });
  if (!allowed) throw new HttpsError("resource-exhausted", MESSAGES[kind]);
}
