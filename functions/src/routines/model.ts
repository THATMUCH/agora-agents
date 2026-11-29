import { checkOutgoing } from "../guards.js";
import { DEFAULT_SCHEDULE_TTL_MS, nextRunAfter, validateCron } from "./cron.js";
import { compileMatch } from "./matchExpression.js";
import type { WebhookProvider } from "./webhookVerify.js";

export { DEFAULT_SCHEDULE_TTL_MS };

const PROVIDERS: readonly WebhookProvider[] = ["github", "stripe", "slack", "standard"];
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const NAME_MAX = 80;
const PROMPT_MAX = 2000;
const SECRET_MIN = 16;
const SECRET_MAX = 200;
const MATCH_MAX = 500;
const TTL_MAX = 7 * 24 * 3600 * 1000;

export interface RoutineDraft {
  name: string;
  roomId: string;
  botId: string;
  prompt: string;
  enabled: boolean;
  triggerType: "schedule" | "webhook";
  cron?: string;
  timezone?: string;
  provider?: WebhookProvider;
  secret?: string;
  match?: string;
  ttlMs?: number;
  nextRunAt?: number;
}

export interface PublicRoutine {
  id: string;
  name: string;
  roomId: string;
  botId: string;
  prompt: string;
  enabled: boolean;
  triggerType: "schedule" | "webhook";
  cron?: string;
  timezone?: string;
  provider?: WebhookProvider;
  match?: string;
  ttlMs?: number;
  nextRunAt?: number;
  lastFiredAt?: number;
  lastError?: string;
  createdAt: number;
  webhookUrl?: string;
}

export type CleanRoutine = { ok: true; value: RoutineDraft } | { ok: false; error: string };

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function ttlOf(raw: unknown, fallback: number | undefined): number | undefined | { error: string } {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = typeof raw === "number" ? raw : Number.NaN;
  if (!Number.isFinite(n) || n < 1000 || n > TTL_MAX) return { error: "La durée de validité doit être entre 1 seconde et 7 jours." };
  return n;
}

/** Validates a routine before it is stored. The webhook secret is kept; `toPublicRoutine` removes it. */
export function cleanRoutineInput(raw: unknown, now: number): CleanRoutine {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = str(body.name).replace(/\s+/g, " ").slice(0, NAME_MAX);
  const roomId = str(body.roomId);
  const botId = str(body.botId);
  const prompt = str(body.prompt);
  if (!name) return { ok: false, error: "Donne un nom à la routine." };
  if (!ID.test(roomId) || !ID.test(botId)) return { ok: false, error: "Salon ou bot invalide." };
  if (!prompt || prompt.length > PROMPT_MAX) return { ok: false, error: `La consigne doit faire entre 1 et ${PROMPT_MAX} caractères.` };
  if (!checkOutgoing(prompt).ok && !prompt.includes("${")) return { ok: false, error: "La consigne ressemble à un secret. Aucun secret dans le salon." };

  const trigger = body.trigger && typeof body.trigger === "object" ? (body.trigger as Record<string, unknown>) : {};
  const ttl = ttlOf(trigger.ttlMs, undefined);
  if (ttl && typeof ttl === "object") return { ok: false, error: ttl.error };

  if (trigger.type === "schedule") {
    const cron = str(trigger.cron);
    const timezone = str(trigger.timezone) || "UTC";
    if (timezone.length > 64) return { ok: false, error: "Fuseau horaire invalide." };
    try {
      validateCron(cron, timezone);
    } catch (e) {
      return { ok: false, error: `Expression cron ou fuseau invalide (${(e as Error).message}).` };
    }
    return {
      ok: true,
      value: {
        name,
        roomId,
        botId,
        prompt,
        enabled: true,
        triggerType: "schedule",
        cron,
        timezone,
        ttlMs: typeof ttl === "number" ? ttl : DEFAULT_SCHEDULE_TTL_MS,
        nextRunAt: nextRunAfter(cron, now, timezone),
      },
    };
  }

  if (trigger.type === "webhook") {
    const provider = str(trigger.provider);
    if (!PROVIDERS.includes(provider as WebhookProvider)) return { ok: false, error: "Fournisseur de webhook inconnu." };
    const secret = typeof trigger.secret === "string" ? trigger.secret : "";
    if (secret.length < SECRET_MIN || secret.length > SECRET_MAX || /[\r\n]/.test(secret)) return { ok: false, error: `Le secret du webhook doit faire entre ${SECRET_MIN} et ${SECRET_MAX} caractères.` };
    const match = str(trigger.match);
    if (match.length > MATCH_MAX) return { ok: false, error: "Le filtre est trop long." };
    if (match) {
      try {
        compileMatch(match);
      } catch (e) {
        return { ok: false, error: `Filtre invalide (${(e as Error).message}).` };
      }
    }
    return {
      ok: true,
      value: {
        name,
        roomId,
        botId,
        prompt,
        enabled: true,
        triggerType: "webhook",
        provider: provider as WebhookProvider,
        secret,
        ...(match ? { match } : {}),
        ...(typeof ttl === "number" ? { ttlMs: ttl } : {}),
      },
    };
  }

  return { ok: false, error: "Choisis un horaire ou un webhook." };
}

/** What the owner may see. The webhook secret is never included. */
export function toPublicRoutine(id: string, data: RoutineDraft & { createdAt: number; enabled?: boolean; lastFiredAt?: number; lastError?: string }, origin = ""): PublicRoutine {
  const triggerType = data.triggerType === "webhook" ? "webhook" : "schedule";
  return {
    id,
    name: data.name,
    roomId: data.roomId,
    botId: data.botId,
    prompt: data.prompt,
    enabled: data.enabled !== false,
    triggerType,
    ...(data.cron ? { cron: data.cron } : {}),
    ...(data.timezone ? { timezone: data.timezone } : {}),
    ...(data.provider ? { provider: data.provider } : {}),
    ...(data.match ? { match: data.match } : {}),
    ...(typeof data.ttlMs === "number" ? { ttlMs: data.ttlMs } : {}),
    ...(typeof data.nextRunAt === "number" ? { nextRunAt: data.nextRunAt } : {}),
    ...(typeof data.lastFiredAt === "number" ? { lastFiredAt: data.lastFiredAt } : {}),
    ...(data.lastError ? { lastError: data.lastError } : {}),
    createdAt: data.createdAt,
    ...(triggerType === "webhook" ? { webhookUrl: `${origin}/routines/hook/${id}` } : {}),
  };
}
