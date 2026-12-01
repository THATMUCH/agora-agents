/**
 * Pure security helpers for bot-proposed shell commands (docs/TERMINAL.md).
 * Used by the local engine and panel; kept free of Electron/Node spawn so Vitest can cover them.
 */
import { isAbsolute, relative, sep } from "node:path";

/**
 * Fixed system directories allowed on a command PATH. Relative, empty, `.`, and user-writable prefixes are dropped.
 * `/opt/homebrew/bin` (Apple Silicon Homebrew) and `/usr/local/bin` (Intel Homebrew / common Unix) are included
 * deliberately; the list stays closed otherwise.
 */
export const SAFE_PATH_DIRS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"] as const;

/** Closed allow-list of variables copied into a command process. */
export const KEPT_ENV = ["HOME", "USER", "LANG", "TMPDIR", "SHELL"] as const;

/** Names that look like credentials even if they somehow appear in a parent env. */
const SECRET_ENV = /(TOKEN|KEY|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_KEY|AUTH)/i;
const PROVIDER_ENV =
  /^(AI_|OPENAI_|ANTHROPIC_|GEMINI_|GOOGLE_|FIREBASE_|GCLOUD_|AWS_|AZURE_|GITHUB_|MUSE_|AGORA_|SALON_)/i;

/** True when an environment variable name must never reach a bot command. */
export function isSecretEnvName(name: string): boolean {
  if (!name) return true;
  if (SECRET_ENV.test(name)) return true;
  if (PROVIDER_ENV.test(name)) return true;
  return false;
}

/**
 * Build a clean PATH from a fixed allow-list. Keeps only absolute entries that match SAFE_PATH_DIRS
 * (exact or under that prefix), drops `.`, empty, relative, and anything else.
 */
export function sanitizePath(raw: string | undefined, allowList: readonly string[] = SAFE_PATH_DIRS): string {
  const allowed = new Set(allowList);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (raw ?? "").split(":")) {
    if (!part || part === "." || !isAbsolute(part)) continue;
    // Exact match against the allow-list only: never keep a parent-process prefix that happens to start with /usr/bin.
    if (!allowed.has(part)) continue;
    if (seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  // Always fall back to the allow-list order when the parent PATH was empty or fully stripped.
  if (out.length === 0) return allowList.filter((d) => isAbsolute(d)).join(":");
  return out.join(":");
}

/** Closed environment for a command: allow-listed names only, plus a sanitized PATH. Secrets never copy through. */
export function commandEnv(
  base: Record<string, string | undefined>,
  path: string,
  keep: readonly string[] = KEPT_ENV,
): Record<string, string> {
  const env: Record<string, string> = { PATH: sanitizePath(path) };
  for (const name of keep) {
    if (isSecretEnvName(name)) continue;
    const value = base[name];
    if (value) env[name] = value;
  }
  return env;
}

/** True when `child` is the same as or inside `parent` (string paths; caller must realpath first). */
export function pathInside(parent: string, child: string): boolean {
  if (!parent || !child || !isAbsolute(parent) || !isAbsolute(child)) return false;
  if (parent === "/" || parent === sep) return false;
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Reject the filesystem root and empty paths as a workspace. */
export function isUnsafeWorkspace(path: string): boolean {
  if (!path || !isAbsolute(path)) return true;
  if (path === "/" || path === sep) return true;
  return false;
}

/**
 * Neutralize control characters and neutralize literal `\u` / `\x` forms so bot text cannot inject
 * terminal codes, fake UI chrome, or break JSON when re-serialized.
 *
 * Backslashes are doubled first, so a bot-written `\u001b` stays inert text (`\\u001b`) instead of
 * becoming ESC when a later consumer interprets escapes. Real control bytes become `\u00XX`.
 */
export function escapeCommandText(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (ch === "\\") {
      out += "\\\\";
      continue;
    }
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
      continue;
    }
    out += ch;
  }
  return out;
}

/** ANSI and OSC sequences. Each alternative stops on a distinct character class (no nested backtracking). */
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S])/g;

/** Strip terminal sequences, then escape leftover controls for safe UI / JSON / logs. */
export function plainSafeOutput(output: string): string {
  return escapeCommandText(output.replace(ANSI, ""));
}

/** JSON serialization that runs escapeCommandText on every string leaf. */
export function safeJsonStringify(value: unknown): string {
  return JSON.stringify(value, (_key, leaf) => (typeof leaf === "string" ? escapeCommandText(leaf) : leaf));
}

/**
 * Bot commands are offered only in local desktop when the local MCP handler attaches the commands port.
 * Firebase cloud and remote MCP never get that port.
 */
export function commandFeatureEnabled(ctx: {
  runtime: "demo" | "local" | "cloud";
  /** Desktop panel present (false for headless `npm run local`). */
  hasPanel: boolean;
  /** Commands port attached on this MCP request (local desktop only). */
  commandsPortAttached: boolean;
}): boolean {
  return ctx.runtime === "local" && ctx.hasPanel && ctx.commandsPortAttached;
}

/** Statuses that must never start a process. */
export const NON_RUNNABLE: ReadonlySet<string> = new Set(["expired", "cancelled", "refused", "succeeded", "failed", "running"]);

export function mayRunStatus(status: string): boolean {
  return status === "pending";
}
