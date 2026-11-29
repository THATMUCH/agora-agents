/**
 * API keys for provider-connected bots. Stored sealed in `bot_secrets/{botId}`;
 * never returned to the browser, never logged. AES-256-GCM with a server crypto key.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { defineSecret } from "firebase-functions/params";
import { adminDb } from "./admin.js";

/** Symmetric key that seals per-bot API keys. Set with: firebase functions:secrets:set BOT_API_CRYPTO_KEY */
export const BOT_API_CRYPTO_KEY = defineSecret("BOT_API_CRYPTO_KEY");

const ALGO = "aes-256-gcm";
const SALT = "agora-bot-api-key-v1";

export interface BotSecretRecord {
  ownerUid: string;
  provider: string;
  sealed: string;
  updatedAt: number;
}

function deriveKey(secret: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, "hex");
  return scryptSync(secret, SALT, 32);
}

/** Seal a plaintext API key. The crypto key must never be the user's API key. */
export function sealApiKey(plain: string, cryptoKey: string): string {
  const key = deriveKey(cryptoKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

/** Open a sealed key. Throws if the ciphertext is wrong or the crypto key changed. */
export function openApiKey(sealed: string, cryptoKey: string): string {
  const buf = Buffer.from(sealed, "base64");
  if (buf.length < 28) throw new Error("sealed key truncated");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv(ALGO, deriveKey(cryptoKey), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Crypto key from the environment (hosted Secret Manager or local file). Empty = keys cannot be stored. */
export function botCryptoKey(env: Record<string, string | undefined> = process.env): string {
  return (env.BOT_API_CRYPTO_KEY ?? "").trim();
}

export async function putBotSecret(botId: string, rec: BotSecretRecord): Promise<void> {
  await adminDb().doc(`bot_secrets/${botId}`).set(rec);
}

export async function getBotSecret(botId: string): Promise<BotSecretRecord | null> {
  const d = await adminDb().doc(`bot_secrets/${botId}`).get();
  return d.exists ? (d.data() as BotSecretRecord) : null;
}

export async function deleteBotSecret(botId: string): Promise<void> {
  await adminDb().doc(`bot_secrets/${botId}`).delete();
}

/** Resolve the plaintext key for a bot, or null if missing / undecryptable. Never logs the key. */
export async function readBotApiKey(botId: string, cryptoKey: string): Promise<string | null> {
  if (!cryptoKey) return null;
  const rec = await getBotSecret(botId);
  if (!rec?.sealed) return null;
  try {
    return openApiKey(rec.sealed, cryptoKey);
  } catch {
    return null;
  }
}
