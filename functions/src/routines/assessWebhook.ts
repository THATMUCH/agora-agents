import { checkOutgoing } from "../guards.js";
import { evaluateMatch, type MatchContext } from "./matchExpression.js";
import { renderTemplate } from "./renderTemplate.js";
import { deliveryId, verifySignature, type WebhookProvider } from "./webhookVerify.js";

export interface WebhookRoutine {
  enabled: boolean;
  provider: WebhookProvider;
  secret: string;
  match?: string;
  prompt: string;
}

export type WebhookVerdict =
  | { status: 401 }
  | { status: 204; reason: "paused" | "nomatch" | "rejected"; deliveryKey: string }
  | { status: 200; text: string; deliveryKey: string; firedAt: number };

function headersOf(raw: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") out[key.toLowerCase()] = value;
  return out;
}

function bodyOf(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // Not JSON: filters that read `body` simply do not match.
  }
  return {};
}

/**
 * Signature, replay id, filter, and template. A bad signature is only `{ status: 401 }`.
 * A valid delivery that should not speak is 204 and still carries a delivery key so it can be remembered.
 */
export function assessWebhook(routine: WebhookRoutine, request: { rawBody: string; headers: Record<string, string | undefined>; now: number }): WebhookVerdict {
  const headers = headersOf(request.headers);
  if (!verifySignature(routine.provider, { rawBody: request.rawBody, headers, secret: routine.secret }, request.now).ok) return { status: 401 };
  const key = deliveryId(routine.provider, headers);
  if (!key) return { status: 401 };
  if (!routine.enabled) return { status: 204, reason: "paused", deliveryKey: key };

  const event = headers["x-github-event"] || headers["x-github-event".toLowerCase()] || routine.provider;
  const ctx: MatchContext = { event, body: bodyOf(request.rawBody), headers, output: request.rawBody };
  if (routine.match && !evaluateMatch(routine.match, ctx)) return { status: 204, reason: "nomatch", deliveryKey: key };

  const text = renderTemplate(routine.prompt, ctx);
  if (!checkOutgoing(text).ok) return { status: 204, reason: "rejected", deliveryKey: key };
  return { status: 200, text, deliveryKey: key, firedAt: request.now };
}
