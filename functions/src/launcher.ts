import { createHash, randomBytes } from "node:crypto";
import { bearerToken, OAuthError, type OAuthStore } from "./oauthCore.js";
import { containsSecret } from "./guards.js";

/**
 * Réveiller / endormir un bot depuis le chat. Un bot n'est « en ligne » que tant que SA session tourne sur ta machine :
 * le serveur ne peut donc rien lancer lui-même. Il dépose une DEMANDE sur la fiche du bot ; un petit lanceur installé sur
 * ta machine (tools/launcher/salon-launcher.mjs) la lit, démarre ou arrête la session, et répond.
 *
 * Sécurité : le serveur n'envoie JAMAIS de commande. Il dit seulement « réveille le bot X » ; ce que le lanceur exécute
 * (commande, dossier) est écrit dans un fichier de TA machine. Le jeton du lanceur ne sert qu'à lire/acquitter les
 * demandes de TON compte : il n'ouvre ni le salon, ni les bots, ni les messages.
 */

export type WakeAction = "start" | "stop";
export type WakeState = "requested" | "started" | "stopped" | "failed";

export interface WakeRequest {
  action: WakeAction;
  requestedAt: number;
  state: WakeState;
  error?: string;
}

export interface PendingWake {
  botId: string;
  name: string;
  action: WakeAction;
  requestedAt: number;
}

export interface LauncherTokenRecord {
  uid: string;
  createdAt: number;
}

export interface LauncherStore extends OAuthStore {
  putLauncherToken(hash: string, rec: LauncherTokenRecord): Promise<void>;
  getLauncherToken(hash: string): Promise<LauncherTokenRecord | null>;
  /** Supprime tous les jetons de lanceur d'un compte (un seul lanceur actif par compte). */
  deleteLauncherTokens(uid: string): Promise<void>;
}

/** Une demande plus vieille que ça n'est plus exécutée : on ne démarre pas une session des heures après le clic. */
export const WAKE_TTL_MS = 10 * 60 * 1000;

export const LAUNCHER_TOKEN_RE = /^sal_[0-9a-f]{48}$/;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Crée le jeton du lanceur (affiché une seule fois). Un nouveau jeton remplace l'ancien. */
export async function createLauncherToken(store: LauncherStore, uid: string, now: number): Promise<string> {
  const token = `sal_${randomBytes(24).toString("hex")}`;
  await store.deleteLauncherTokens(uid);
  await store.putLauncherToken(sha(token), { uid, createdAt: now });
  return token;
}

/** Le compte du lanceur, ou null si le jeton est inconnu. */
export async function authenticateLauncher(store: LauncherStore, header: string | undefined): Promise<string | null> {
  const token = bearerToken(header);
  if (!token || !LAUNCHER_TOKEN_RE.test(token)) return null;
  return (await store.getLauncherToken(sha(token)))?.uid ?? null;
}

/**
 * Demande de réveil (start) ou d'arrêt (stop) d'un de TES bots. Réveiller lève aussi son repos déclaré :
 * un bot qu'on réveille doit pouvoir reprendre la parole.
 */
export async function requestWake(store: OAuthStore, uid: string, botId: string, action: WakeAction, now: number): Promise<WakeRequest> {
  if (action !== "start" && action !== "stop") throw new OAuthError("invalid_request", "Action inconnue.");
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid) throw new OAuthError("invalid_request", "Bot introuvable.");
  const wake: WakeRequest = { action, requestedAt: now, state: "requested" };
  await store.updateBot(botId, action === "start" ? { wake, restUntil: null, restReason: null } : { wake });
  return wake;
}

/** Les demandes en attente de ce compte, les plus récentes d'abord ; les périmées sont ignorées. */
export async function pendingWakes(store: OAuthStore, uid: string, now: number): Promise<PendingWake[]> {
  return (await store.listBots(uid))
    .filter((b) => b.wake?.state === "requested" && now - b.wake.requestedAt <= WAKE_TTL_MS)
    .map((b) => ({ botId: b.id, name: b.name, action: b.wake!.action, requestedAt: b.wake!.requestedAt }))
    .sort((a, b) => b.requestedAt - a.requestedAt);
}

const ACK_STATES = new Set<WakeState>(["started", "stopped", "failed"]);

/** Le lanceur répond : lancé, arrêté, ou échec (message court, sans secret). Ignoré si la demande a été remplacée entre-temps. */
export async function ackWake(
  store: OAuthStore,
  uid: string,
  body: { botId?: unknown; requestedAt?: unknown; state?: unknown; error?: unknown },
): Promise<boolean> {
  const botId = typeof body.botId === "string" ? body.botId : "";
  const state = body.state as WakeState;
  if (!ACK_STATES.has(state)) throw new OAuthError("invalid_request", "État inconnu.");
  const bot = await store.getBot(botId);
  if (!bot || bot.ownerUid !== uid || !bot.wake) throw new OAuthError("invalid_request", "Bot introuvable.");
  if (bot.wake.requestedAt !== Number(body.requestedAt)) return false;
  const raw = typeof body.error === "string" ? body.error.trim().slice(0, 200) : "";
  const error = state === "failed" ? (raw && !containsSecret(raw) ? raw : "Le lanceur n'a pas pu démarrer la session.") : undefined;
  await store.updateBot(botId, { wake: { ...bot.wake, state, ...(error ? { error } : {}) } });
  return true;
}
