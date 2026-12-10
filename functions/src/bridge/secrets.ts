/**
 * Bridge credentials (Telegram bot token + webhook secret_token).
 * Stored sealed in bridge_secrets/{roomId}, same AES-256-GCM scheme as bot_secrets.
 * Never logged, never returned to the client.
 */
import { randomBytes } from "node:crypto";
import { adminDb } from "../admin.js";
import { openApiKey, sealApiKey } from "../botSecrets.js";

export interface BridgeSecretRecord {
  ownerUid: string;
  provider: "telegram";
  /** Sealed JSON: { botToken, webhookSecret }. */
  sealed: string;
  updatedAt: number;
}

export interface BridgeSecretPayload {
  botToken: string;
  webhookSecret: string;
}

export function bridgeSecretAad(roomId: string): string {
  return `bridge_secrets/${roomId}`;
}

export function sealBridgePayload(payload: BridgeSecretPayload, cryptoKey: string, roomId: string): string {
  return sealApiKey(JSON.stringify(payload), cryptoKey, bridgeSecretAad(roomId));
}

export function openBridgePayload(sealed: string, cryptoKey: string, roomId: string): BridgeSecretPayload {
  const plain = openApiKey(sealed, cryptoKey, bridgeSecretAad(roomId));
  const parsed = JSON.parse(plain) as Partial<BridgeSecretPayload>;
  if (typeof parsed.botToken !== "string" || typeof parsed.webhookSecret !== "string") {
    throw new Error("bridge secret payload invalid");
  }
  if (!parsed.botToken || !parsed.webhookSecret) throw new Error("bridge secret payload empty");
  return { botToken: parsed.botToken, webhookSecret: parsed.webhookSecret };
}

/** Fresh webhook secret_token for Telegram setWebhook (32 random bytes, hex). */
export function newWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

export async function putBridgeSecret(roomId: string, rec: BridgeSecretRecord): Promise<void> {
  await adminDb().doc(`bridge_secrets/${roomId}`).set(rec);
}

export async function getBridgeSecret(roomId: string): Promise<BridgeSecretRecord | null> {
  const d = await adminDb().doc(`bridge_secrets/${roomId}`).get();
  return d.exists ? (d.data() as BridgeSecretRecord) : null;
}

export async function deleteBridgeSecret(roomId: string): Promise<void> {
  await adminDb().doc(`bridge_secrets/${roomId}`).delete();
}

/** Resolve plaintext credentials, or null. Never logs the token. */
export async function readBridgePayload(roomId: string, cryptoKey: string): Promise<BridgeSecretPayload | null> {
  if (!cryptoKey) return null;
  const rec = await getBridgeSecret(roomId);
  if (!rec?.sealed) return null;
  try {
    return openBridgePayload(rec.sealed, cryptoKey, roomId);
  } catch {
    return null;
  }
}
