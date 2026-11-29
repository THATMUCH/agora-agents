/**
 * Ported from Zooid `packages/cli/src/daemon/webhook-verify.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: the clock is injected, every Stripe `v1` is checked (secret
 * rotation), and a signature of the wrong length is a rejection instead of a throw.
 * Nothing in the result says why a request was refused.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const FRESHNESS_S = 300;

export type WebhookProvider = "github" | "stripe" | "slack" | "standard";

export interface VerifyInput {
  rawBody: string;
  headers: Record<string, string | undefined>;
  secret: string;
}

export type VerifyResult = { ok: true } | { ok: false };

/** Always calls a constant-time compare. A different length cannot throw and cannot match. */
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    timingSafeEqual(left, Buffer.alloc(left.length));
    return false;
  }
  return timingSafeEqual(left, right);
}

function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

function isFresh(tsRaw: string, now: number): boolean {
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts)) return false;
  return Math.abs(now / 1000 - ts) <= FRESHNESS_S;
}

function verifyGithub(input: VerifyInput): VerifyResult {
  const header = input.headers["x-hub-signature-256"];
  if (!header) return { ok: false };
  const eq = header.indexOf("=");
  const scheme = eq >= 0 ? header.slice(0, eq) : "";
  const sig = eq >= 0 ? header.slice(eq + 1) : "";
  if (scheme !== "sha256" || !sig) return { ok: false };
  return safeEqual(sig, hmacHex(input.secret, input.rawBody)) ? { ok: true } : { ok: false };
}

function verifyStripe(input: VerifyInput, now: number): VerifyResult {
  const header = input.headers["stripe-signature"];
  if (!header) return { ok: false };
  let ts = "";
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key === "t") ts = value;
    if (key === "v1" && value) sigs.push(value);
  }
  if (!ts || sigs.length === 0 || !isFresh(ts, now)) return { ok: false };
  const expected = hmacHex(input.secret, `${ts}.${input.rawBody}`);
  let ok = false;
  for (const sig of sigs) ok = safeEqual(sig, expected) || ok;
  return ok ? { ok: true } : { ok: false };
}

function verifySlack(input: VerifyInput, now: number): VerifyResult {
  const header = input.headers["x-slack-signature"];
  const ts = input.headers["x-slack-request-timestamp"];
  if (!header || !ts || !header.startsWith("v0=")) return { ok: false };
  if (!isFresh(ts, now)) return { ok: false };
  const expected = hmacHex(input.secret, `v0:${ts}:${input.rawBody}`);
  return safeEqual(header.slice("v0=".length), expected) ? { ok: true } : { ok: false };
}

function verifyStandard(input: VerifyInput, now: number): VerifyResult {
  const header = input.headers["webhook-signature"];
  const id = input.headers["webhook-id"];
  const ts = input.headers["webhook-timestamp"];
  if (!header || !id || !ts || !isFresh(ts, now)) return { ok: false };
  const candidate = header
    .split(" ")
    .map((part) => (part.startsWith("v1,") ? part.slice("v1,".length) : undefined))
    .find((value) => value !== undefined);
  if (!candidate) return { ok: false };
  const expected = createHmac("sha256", input.secret).update(`${id}.${ts}.${input.rawBody}`).digest("base64");
  return safeEqual(candidate, expected) ? { ok: true } : { ok: false };
}

const VERIFIERS: Record<WebhookProvider, (input: VerifyInput, now: number) => VerifyResult> = {
  github: (input) => verifyGithub(input),
  stripe: verifyStripe,
  slack: verifySlack,
  standard: verifyStandard,
};

/** `{ ok: false }` on every failure. Callers must not learn which check failed. */
export function verifySignature(provider: WebhookProvider, input: VerifyInput, now = Date.now()): VerifyResult {
  try {
    return VERIFIERS[provider](input, now);
  } catch {
    return { ok: false };
  }
}

/** Provider delivery id used for replay protection. Missing means the request cannot be deduped, so it is refused. */
export function deliveryId(provider: WebhookProvider, headers: Record<string, string | undefined>): string | null {
  if (provider === "github") {
    const id = headers["x-github-delivery"]?.trim();
    return id ? id.slice(0, 200) : null;
  }
  if (provider === "slack") {
    const ts = headers["x-slack-request-timestamp"];
    const sig = headers["x-slack-signature"];
    return ts && sig ? `slack:${ts}:${sig.slice(0, 80)}` : null;
  }
  if (provider === "stripe") {
    const header = headers["stripe-signature"];
    if (!header) return null;
    const ts = header
      .split(",")
      .map((part) => part.split("="))
      .find(([key]) => key === "t")?.[1];
    if (!ts) return null;
    return `stripe:${ts}:${createHash("sha256").update(header).digest("hex").slice(0, 32)}`;
  }
  const id = headers["webhook-id"]?.trim();
  return id ? id.slice(0, 200) : null;
}
