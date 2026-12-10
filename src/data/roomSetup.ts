/**
 * Versioned room-setup files: export and import objective, rules, role slots,
 * skills, shared note and routine definitions. Never messages, memory,
 * approvals, member ids, keys, tokens or webhook secrets.
 */
import { containsSecret } from "../../functions/src/guards.js";
import { MAX_NOTE_CHARS } from "./sharedBoard";
import {
  MAX_OBJECTIVE,
  MAX_ROLE_LENGTH,
  MAX_ROLES,
  MAX_RULE_LENGTH,
  MAX_RULES,
  cleanContext,
  type ContextInput,
} from "./roomContext";
import { MAX_DESCRIPTION, MAX_TAG, cleanRoomMeta } from "./roomMeta";
import { MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME, cleanSkill, type SkillInput } from "./skills";
import type { Agent, RoomContext, RoomState, Skill } from "../types";
import type { RoutineView } from "./routinesApi";

export const ROOM_SETUP_FORMAT = "agora-room-setup";
export const ROOM_SETUP_VERSION = 1;

/** Reject files larger than this (UTF-8 byte length of the raw text). */
export const MAX_SETUP_BYTES = 64_000;
export const MAX_SETUP_SKILLS = 50;
export const MAX_SETUP_ROUTINES = 20;
export const MAX_ROLE_SLOT_ID = 32;
export const MAX_ROLE_SLOT_LABEL = 80;
export const MAX_ROLE_SLOT_DESCRIPTION = 200;
export const MAX_ROUTINE_NAME = 80;
export const MAX_ROUTINE_PROMPT = 2000;
export const MAX_CRON = 120;
export const MAX_TIMEZONE = 64;
export const MAX_MATCH = 500;

const ROLE_SLOT_ID = /^[a-z][a-z0-9_-]{0,31}$/;
const WEBHOOK_PROVIDERS = ["github", "stripe", "slack", "standard"] as const;

/** Keys that must never appear in a setup file (export or import). */
export const FORBIDDEN_SETUP_KEYS = [
  "secret",
  "apiKey",
  "api_key",
  "token",
  "accessToken",
  "refreshToken",
  "webhookSecret",
  "webhook_secret",
  "sealedKey",
  "sealed_key",
  "hasApiKey",
  "ownerUid",
  "memberId",
  "member_id",
  "uid",
  "password",
  "authorization",
  "messages",
  "memory",
  "approvals",
  "presence",
  "turn",
  "command",
  "cwd",
  "folder",
  "terminal",
  "webhookUrl",
  "webhook_url",
] as const;

export type WebhookProvider = (typeof WEBHOOK_PROVIDERS)[number];

export interface RoleSlot {
  /** Stable slot id used when mapping to a bot at apply time (not a member id). */
  id: string;
  /** Short label shown in the UI ("Reviewer"). */
  label: string;
  /** Optional longer description of the role. */
  description?: string;
}

export interface SetupSkill {
  name: string;
  description: string;
  /** Role slot that should own the skill after mapping; omitted or "human" → Admin. */
  ownerRole?: string;
}

export type SetupRoutineTrigger =
  | { type: "schedule"; cron: string; timezone?: string }
  | { type: "webhook"; provider: WebhookProvider; match?: string };

export interface SetupRoutine {
  name: string;
  prompt: string;
  /** Role slot that receives the floor when the routine fires. */
  botRole: string;
  trigger: SetupRoutineTrigger;
  ttlMs?: number;
}

/** Whitelisted room-setup document (version 1). */
export interface RoomSetup {
  format: typeof ROOM_SETUP_FORMAT;
  version: typeof ROOM_SETUP_VERSION;
  /** Suggested room name (optional; the human may override at create time). */
  name?: string;
  description?: string;
  tag?: string;
  objective: string;
  rules: string[];
  roles: RoleSlot[];
  skills: SetupSkill[];
  note: string;
  routines: SetupRoutine[];
}

export type ParseSetupResult = { ok: true; setup: RoomSetup } | { ok: false; error: string };

export interface SetupPreview {
  setup: RoomSetup;
  /** Human-readable summary lines for the import preview. */
  summary: string[];
  /** Full rule texts that will be written into the room context. */
  rules: string[];
  /** Skills (name + description) that will be created. */
  skills: SetupSkill[];
  /** Shared note text that every bot will see. Empty when there is none. */
  note: string;
  /** Schedule routines that can be created after bots are mapped. */
  scheduleRoutines: SetupRoutine[];
  /** Webhook routines that need a human-supplied secret later (never auto-created). */
  webhookRoutines: SetupRoutine[];
}

export interface ExportSetupInput {
  context: RoomContext;
  skills: Skill[];
  note: string;
  agents: Agent[];
  description?: string;
  tag?: string;
  /** Suggested name for the file / new room. */
  name?: string;
  /** Public routines only; secrets and webhook URLs are stripped. */
  routines?: RoutineView[];
}

const oneLine = (s: unknown, max: number) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, max) : "");

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Walk a JSON value and refuse any forbidden key name (case-insensitive). */
export function findForbiddenKey(value: unknown, path = ""): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findForbiddenKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if ((FORBIDDEN_SETUP_KEYS as readonly string[]).some((f) => f.toLowerCase() === lower)) {
      return path ? `${path}.${key}` : key;
    }
    const hit = findForbiddenKey(child, path ? `${path}.${key}` : key);
    if (hit) return hit;
  }
  return null;
}

function refuseSecret(label: string, text: string): string | null {
  if (containsSecret(text)) return `${label} looks like a secret (key or token). Remove it.`;
  return null;
}

function slugRoleId(label: string, used: Set<string>): string {
  const base = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ROLE_SLOT_ID) || "role";
  let id = base.startsWith("role") || /^[a-z]/.test(base) ? base : `r-${base}`.slice(0, MAX_ROLE_SLOT_ID);
  if (!ROLE_SLOT_ID.test(id)) id = `role-${used.size + 1}`;
  let n = 2;
  let candidate = id;
  while (used.has(candidate)) {
    const suffix = `-${n}`;
    candidate = `${id.slice(0, MAX_ROLE_SLOT_ID - suffix.length)}${suffix}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Build a setup document from a live room. Role slots are derived from role
 * labels (never stored member/bot ids). Webhook secrets and URLs are dropped.
 */
export function exportRoomSetup(input: ExportSetupInput): RoomSetup {
  const used = new Set<string>();
  const botToSlot = new Map<string, string>();
  const roles: RoleSlot[] = [];

  for (const [botId, roleText] of Object.entries(input.context.roles)) {
    const label = oneLine(roleText, MAX_ROLE_SLOT_LABEL);
    if (!botId || !label) continue;
    if (roles.length >= MAX_ROLES) break;
    const agent = input.agents.find((a) => a.id === botId);
    const id = slugRoleId(label, used);
    botToSlot.set(botId, id);
    roles.push({
      id,
      label,
      ...(agent ? { description: oneLine(`Was: ${agent.name}`, MAX_ROLE_SLOT_DESCRIPTION) || undefined } : {}),
    });
  }

  const skills: SetupSkill[] = [];
  for (const skill of input.skills) {
    if (skills.length >= MAX_SETUP_SKILLS) break;
    const name = oneLine(skill.name, MAX_SKILL_NAME);
    if (!name) continue;
    const description = oneLine(skill.description, MAX_SKILL_DESCRIPTION);
    const ownerRole = skill.owner === "human" ? "human" : botToSlot.get(skill.owner);
    skills.push({
      name,
      description,
      ...(ownerRole ? { ownerRole } : {}),
    });
  }

  const routines: SetupRoutine[] = [];
  for (const routine of input.routines ?? []) {
    if (routines.length >= MAX_SETUP_ROUTINES) break;
    const name = oneLine(routine.name, MAX_ROUTINE_NAME);
    const prompt = typeof routine.prompt === "string" ? routine.prompt.trim().slice(0, MAX_ROUTINE_PROMPT) : "";
    if (!name || !prompt) continue;
    const botRole = botToSlot.get(routine.botId);
    if (!botRole) continue;
    if (routine.triggerType === "schedule" && routine.cron) {
      routines.push({
        name,
        prompt,
        botRole,
        trigger: { type: "schedule", cron: oneLine(routine.cron, MAX_CRON), ...(routine.timezone ? { timezone: oneLine(routine.timezone, MAX_TIMEZONE) } : {}) },
        ...(typeof routine.ttlMs === "number" ? { ttlMs: routine.ttlMs } : {}),
      });
    } else if (routine.triggerType === "webhook" && routine.provider && (WEBHOOK_PROVIDERS as readonly string[]).includes(routine.provider)) {
      routines.push({
        name,
        prompt,
        botRole,
        trigger: {
          type: "webhook",
          provider: routine.provider,
          ...(routine.match ? { match: oneLine(routine.match, MAX_MATCH) } : {}),
        },
        ...(typeof routine.ttlMs === "number" ? { ttlMs: routine.ttlMs } : {}),
      });
    }
  }

  const meta = cleanRoomMeta({ description: input.description, tag: input.tag });
  const cleaned = cleanContext(
    { objective: input.context.objective, rules: input.context.rules, roles: {} },
    0,
    "export",
  );
  const note = typeof input.note === "string" ? input.note.trim().slice(0, MAX_NOTE_CHARS) : "";

  const setup: RoomSetup = {
    format: ROOM_SETUP_FORMAT,
    version: ROOM_SETUP_VERSION,
    ...(input.name ? { name: oneLine(input.name, 60) } : {}),
    ...(meta.description ? { description: meta.description } : {}),
    ...(meta.tag ? { tag: meta.tag } : {}),
    objective: cleaned.objective,
    rules: cleaned.rules,
    roles,
    skills,
    note,
    routines,
  };

  // Defence in depth: never return a document that still carries a forbidden key.
  const forbidden = findForbiddenKey(setup);
  if (forbidden) throw new Error(`Export refused: forbidden field ${forbidden}.`);
  for (const text of collectTexts(setup)) {
    if (containsSecret(text)) throw new Error("Export refused: a field looks like a secret.");
  }
  return setup;
}

function collectTexts(setup: RoomSetup): string[] {
  const out: string[] = [
    setup.name ?? "",
    setup.description ?? "",
    setup.tag ?? "",
    setup.objective,
    setup.note,
    ...setup.rules,
  ];
  for (const role of setup.roles) {
    out.push(role.id, role.label, role.description ?? "");
  }
  for (const skill of setup.skills) {
    out.push(skill.name, skill.description, skill.ownerRole ?? "");
  }
  for (const routine of setup.routines) {
    out.push(routine.name, routine.prompt, routine.botRole);
    if (routine.trigger.type === "schedule") {
      out.push(routine.trigger.cron, routine.trigger.timezone ?? "");
    } else {
      out.push(routine.trigger.provider, routine.trigger.match ?? "");
    }
  }
  return out.filter(Boolean);
}

/** Serialize a setup document to pretty JSON (UTF-8). */
export function stringifyRoomSetup(setup: RoomSetup): string {
  return `${JSON.stringify(setup, null, 2)}\n`;
}

export function setupFileName(name: string): string {
  const slug =
    oneLine(name, 40)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "room";
  return `agora-room-${slug}.json`;
}

/**
 * Parse and validate untrusted setup JSON. No code execution. Size must be
 * checked by the caller (byte length of the raw string) before or via `byteLength`.
 */
export function parseRoomSetup(raw: unknown, options: { byteLength?: number; existingRoomNames?: string[] } = {}): ParseSetupResult {
  if (typeof options.byteLength === "number" && options.byteLength > MAX_SETUP_BYTES) {
    return { ok: false, error: `File is too large (${MAX_SETUP_BYTES} bytes at most).` };
  }

  let data: unknown = raw;
  if (typeof raw === "string") {
    const text = raw.replace(/^\uFEFF/, "");
    if (new TextEncoder().encode(text).length > MAX_SETUP_BYTES) {
      return { ok: false, error: `File is too large (${MAX_SETUP_BYTES} bytes at most).` };
    }
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      return { ok: false, error: "File is not valid JSON." };
    }
  }

  if (!isPlainObject(data)) return { ok: false, error: "Setup file must be a JSON object." };

  const forbidden = findForbiddenKey(data);
  if (forbidden) return { ok: false, error: `Forbidden field « ${forbidden} » — setups never carry secrets or member data.` };

  if (data.format !== ROOM_SETUP_FORMAT) return { ok: false, error: `Unknown format (expected ${ROOM_SETUP_FORMAT}).` };
  if (data.version !== ROOM_SETUP_VERSION) return { ok: false, error: `Unsupported version (expected ${ROOM_SETUP_VERSION}).` };

  const objective = oneLine(data.objective, MAX_OBJECTIVE);
  const rulesRaw = Array.isArray(data.rules) ? data.rules : [];
  if (rulesRaw.length > MAX_RULES) return { ok: false, error: `At most ${MAX_RULES} rules.` };
  const rules: string[] = [];
  for (const rule of rulesRaw) {
    if (typeof rule !== "string") return { ok: false, error: "Each rule must be a string." };
    const text = oneLine(rule, MAX_RULE_LENGTH);
    if (text) rules.push(text);
  }

  const rolesRaw = Array.isArray(data.roles) ? data.roles : [];
  if (rolesRaw.length > MAX_ROLES) return { ok: false, error: `At most ${MAX_ROLES} roles.` };
  const roles: RoleSlot[] = [];
  const roleIds = new Set<string>();
  for (const item of rolesRaw) {
    if (!isPlainObject(item)) return { ok: false, error: "Each role must be an object." };
    const id = oneLine(item.id, MAX_ROLE_SLOT_ID);
    const label = oneLine(item.label, MAX_ROLE_SLOT_LABEL);
    if (!id || !ROLE_SLOT_ID.test(id)) return { ok: false, error: `Invalid role id « ${id || "?"} ».` };
    if (!label) return { ok: false, error: "Each role needs a label." };
    if (roleIds.has(id)) return { ok: false, error: `Duplicate role id « ${id} ».` };
    roleIds.add(id);
    const description = oneLine(item.description, MAX_ROLE_SLOT_DESCRIPTION);
    roles.push({ id, label, ...(description ? { description } : {}) });
  }

  const skillsRaw = Array.isArray(data.skills) ? data.skills : [];
  if (skillsRaw.length > MAX_SETUP_SKILLS) return { ok: false, error: `At most ${MAX_SETUP_SKILLS} skills.` };
  const skills: SetupSkill[] = [];
  for (const item of skillsRaw) {
    if (!isPlainObject(item)) return { ok: false, error: "Each skill must be an object." };
    const name = oneLine(item.name, MAX_SKILL_NAME);
    if (!name) return { ok: false, error: "Each skill needs a name." };
    const description = oneLine(item.description, MAX_SKILL_DESCRIPTION);
    const ownerRole = item.ownerRole === undefined || item.ownerRole === null ? undefined : oneLine(item.ownerRole, MAX_ROLE_SLOT_ID);
    if (ownerRole && ownerRole !== "human" && !roleIds.has(ownerRole)) {
      return { ok: false, error: `Skill « ${name} » refers to unknown role « ${ownerRole} ».` };
    }
    skills.push({ name, description, ...(ownerRole ? { ownerRole } : {}) });
  }

  const note = typeof data.note === "string" ? data.note.replace(/\r\n/g, "\n").trim().slice(0, MAX_NOTE_CHARS) : "";
  if (typeof data.note !== "undefined" && typeof data.note !== "string") {
    return { ok: false, error: "Shared note must be a string." };
  }

  const routinesRaw = Array.isArray(data.routines) ? data.routines : [];
  if (routinesRaw.length > MAX_SETUP_ROUTINES) return { ok: false, error: `At most ${MAX_SETUP_ROUTINES} routines.` };
  const routines: SetupRoutine[] = [];
  for (const item of routinesRaw) {
    if (!isPlainObject(item)) return { ok: false, error: "Each routine must be an object." };
    const name = oneLine(item.name, MAX_ROUTINE_NAME);
    const prompt = typeof item.prompt === "string" ? item.prompt.trim().slice(0, MAX_ROUTINE_PROMPT) : "";
    const botRole = oneLine(item.botRole, MAX_ROLE_SLOT_ID);
    if (!name) return { ok: false, error: "Each routine needs a name." };
    if (!prompt) return { ok: false, error: `Routine « ${name} » needs a prompt.` };
    if (!botRole || !roleIds.has(botRole)) return { ok: false, error: `Routine « ${name} » refers to an unknown role.` };
    if (!isPlainObject(item.trigger)) return { ok: false, error: `Routine « ${name} » needs a trigger.` };
    const trigger = item.trigger;
    let parsed: SetupRoutineTrigger;
    if (trigger.type === "schedule") {
      const cron = oneLine(trigger.cron, MAX_CRON);
      if (!cron) return { ok: false, error: `Routine « ${name} » needs a cron expression.` };
      const timezone = oneLine(trigger.timezone, MAX_TIMEZONE) || undefined;
      parsed = { type: "schedule", cron, ...(timezone ? { timezone } : {}) };
    } else if (trigger.type === "webhook") {
      const provider = oneLine(trigger.provider, 32);
      if (!(WEBHOOK_PROVIDERS as readonly string[]).includes(provider)) {
        return { ok: false, error: `Routine « ${name} » has an unknown webhook provider.` };
      }
      const match = oneLine(trigger.match, MAX_MATCH) || undefined;
      parsed = { type: "webhook", provider: provider as WebhookProvider, ...(match ? { match } : {}) };
    } else {
      return { ok: false, error: `Routine « ${name} » must use a schedule or webhook trigger.` };
    }
    const ttlMs = item.ttlMs;
    if (ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs < 1000 || ttlMs > 7 * 24 * 3600 * 1000)) {
      return { ok: false, error: `Routine « ${name} » has an invalid ttlMs.` };
    }
    routines.push({
      name,
      prompt,
      botRole,
      trigger: parsed,
      ...(typeof ttlMs === "number" ? { ttlMs } : {}),
    });
  }

  const meta = cleanRoomMeta({
    description: typeof data.description === "string" ? data.description : "",
    tag: typeof data.tag === "string" ? data.tag : "",
  });
  const name = data.name === undefined || data.name === null ? undefined : oneLine(data.name, 60);
  if (data.name !== undefined && data.name !== null && typeof data.name !== "string") {
    return { ok: false, error: "Suggested name must be a string." };
  }
  if (name && options.existingRoomNames?.some((n) => n.trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: "A room with this name already exists. Import creates a new room — pick another name." };
  }

  const setup: RoomSetup = {
    format: ROOM_SETUP_FORMAT,
    version: ROOM_SETUP_VERSION,
    ...(name ? { name } : {}),
    ...(meta.description ? { description: meta.description.slice(0, MAX_DESCRIPTION) } : {}),
    ...(meta.tag ? { tag: meta.tag.slice(0, MAX_TAG) } : {}),
    objective,
    rules,
    roles,
    skills,
    note,
    routines,
  };

  for (const text of collectTexts(setup)) {
    const err = refuseSecret("A field", text);
    if (err) return { ok: false, error: err };
  }

  // Same bounds as a hand-edited room context / skill / note.
  const asContext = cleanContext({ objective: setup.objective, rules: setup.rules, roles: {} }, 0, "import");
  if (asContext.objective !== setup.objective && setup.objective.length > MAX_OBJECTIVE) {
    return { ok: false, error: "Objective is too long." };
  }
  for (const skill of setup.skills) {
    if (!cleanSkill({ name: skill.name, description: skill.description, owner: "human" })) {
      return { ok: false, error: `Skill « ${skill.name} » is invalid.` };
    }
  }

  return { ok: true, setup };
}

/** Build the preview shown before an import is applied. Includes full texts, not just counts. */
export function previewRoomSetup(setup: RoomSetup): SetupPreview {
  const scheduleRoutines = setup.routines.filter((r) => r.trigger.type === "schedule");
  const webhookRoutines = setup.routines.filter((r) => r.trigger.type === "webhook");
  const summary = [
    setup.name ? `Name: ${setup.name}` : "Name: (you choose)",
    setup.objective ? `Objective: ${setup.objective}` : "Objective: (empty)",
    `Rules: ${setup.rules.length}`,
    `Roles: ${setup.roles.map((r) => r.label).join(", ") || "(none)"}`,
    `Skills: ${setup.skills.length}`,
    setup.note ? `Shared note: ${setup.note.length} characters` : "Shared note: (empty)",
    `Schedule routines: ${scheduleRoutines.length}`,
    webhookRoutines.length
      ? `Webhook routines: ${webhookRoutines.length} (listed only — you add a secret later; never imported)`
      : "Webhook routines: 0",
  ];
  return {
    setup,
    summary,
    rules: [...setup.rules],
    skills: setup.skills.map((skill) => ({ ...skill })),
    note: setup.note,
    scheduleRoutines,
    webhookRoutines,
  };
}

/**
 * Map role slots to bot ids for `setRoomContext` / skills. Unmapped slots are
 * skipped. Never enables terminal access or tool approvals.
 */
export function contextFromSetup(setup: RoomSetup, roleMap: Record<string, string>, now: number, by = "human"): ContextInput {
  const roles: Record<string, string> = {};
  for (const slot of setup.roles) {
    const botId = roleMap[slot.id];
    if (!botId) continue;
    roles[botId] = slot.label;
  }
  return cleanContext({ objective: setup.objective, rules: setup.rules, roles }, now, by);
}

/** Skills ready for `store.addSkill`, with owners resolved through the role map. */
export function skillsFromSetup(setup: RoomSetup, roleMap: Record<string, string>): SkillInput[] {
  const out: SkillInput[] = [];
  for (const skill of setup.skills) {
    const owner =
      !skill.ownerRole || skill.ownerRole === "human" ? "human" : roleMap[skill.ownerRole] ?? "human";
    const clean = cleanSkill({ name: skill.name, description: skill.description, owner });
    if (clean) out.push(clean);
  }
  return out;
}

/**
 * Apply a validated setup onto an existing store that already belongs to a
 * newly created room. Does not create or overwrite a room document, does not
 * enable terminal commands, and does not create webhook routines (no secrets).
 */
export async function applyRoomSetupToStore(
  store: {
    setRoomContext(input: ContextInput): void;
    addSkill(input: SkillInput): boolean;
    saveSharedNote(text: string, expectedVersion: number): Promise<{ ok: true; version: number; note: string } | { ok: false; error: string }>;
    getSnapshot(): RoomState;
  },
  setup: RoomSetup,
  roleMap: Record<string, string>,
  options: {
    now?: number;
    /**
     * When omitted or false, schedule routines are not created even if the file
     * contains them. The human must opt in after reading the prompts.
     */
    createScheduleRoutines?: boolean;
    createScheduleRoutine?: (input: {
      name: string;
      botId: string;
      prompt: string;
      cron: string;
      timezone?: string;
      ttlMs?: number;
    }) => Promise<void>;
  } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = options.now ?? Date.now();
  store.setRoomContext(contextFromSetup(setup, roleMap, now));
  for (const skill of skillsFromSetup(setup, roleMap)) {
    store.addSkill(skill);
  }
  if (setup.note) {
    const version = store.getSnapshot().shared.noteVersion;
    const saved = await store.saveSharedNote(setup.note, version);
    if (!saved.ok) return { ok: false, error: saved.error };
  }
  if (options.createScheduleRoutines && options.createScheduleRoutine) {
    for (const routine of setup.routines) {
      if (routine.trigger.type !== "schedule") continue;
      const botId = roleMap[routine.botRole];
      if (!botId) continue;
      await options.createScheduleRoutine({
        name: routine.name,
        botId,
        prompt: routine.prompt,
        cron: routine.trigger.cron,
        timezone: routine.trigger.timezone,
        ttlMs: routine.ttlMs,
      });
    }
  }
  return { ok: true };
}

/** True when a setup grants no terminal / approval / command privileges. */
export function setupGrantsNoExtraPermissions(setup: RoomSetup): boolean {
  const json = JSON.stringify(setup);
  for (const key of ["command", "cwd", "folder", "terminal", "approvals", "permission"] as const) {
    if (new RegExp(`"${key}"\\s*:`, "i").test(json)) return false;
  }
  return findForbiddenKey(setup) === null;
}
