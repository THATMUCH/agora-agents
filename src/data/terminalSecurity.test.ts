import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  commandEnv,
  commandFeatureEnabled,
  escapeCommandText,
  isSecretEnvName,
  isUnsafeWorkspace,
  mayRunStatus,
  pathInside,
  plainSafeOutput,
  SAFE_PATH_DIRS,
  safeJsonStringify,
  sanitizePath,
} from "./terminalSecurity";

const root = realpathSync(mkdtempSync(join(tmpdir(), "agora-terminal-security-")));
const project = join(root, "project");
const outside = join(root, "outside");
mkdirSync(project);
mkdirSync(join(project, "src"));
mkdirSync(outside);
writeFileSync(join(project, "file.txt"), "x");
symlinkSync(outside, join(project, "escape-link"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("cwd / workspace path containment", () => {
  it("rejects path traversal and symlink escape once paths are resolved", () => {
    const realProject = realpathSync(project);
    const realSrc = realpathSync(join(project, "src"));
    const realOutside = realpathSync(outside);
    const viaLink = realpathSync(join(project, "escape-link"));

    expect(pathInside(realProject, realProject)).toBe(true);
    expect(pathInside(realProject, realSrc)).toBe(true);
    expect(pathInside(realProject, realOutside)).toBe(false);
    expect(pathInside(realProject, viaLink)).toBe(false);
    expect(pathInside(realProject, join(realProject, ".."))).toBe(false);
    expect(pathInside(realProject, `${realProject}-neighbor`)).toBe(false);
    expect(pathInside("/", realProject)).toBe(false);
    expect(isUnsafeWorkspace("/")).toBe(true);
    expect(isUnsafeWorkspace("")).toBe(true);
    expect(isUnsafeWorkspace("relative")).toBe(true);
    expect(isUnsafeWorkspace(realProject)).toBe(false);
  });
});

describe("PATH and secrets sanitization", () => {
  it("keeps only allow-listed absolute system dirs and drops relative, empty, and user prefixes", () => {
    expect(SAFE_PATH_DIRS).toContain("/opt/homebrew/bin");
    expect(SAFE_PATH_DIRS).toContain("/usr/local/bin");
    const dirty = ["/home/me/bin", ".", "", "bin", "/tmp/evil", ...SAFE_PATH_DIRS, "/usr/bin", "/opt/homebrew/bin"].join(":");
    expect(sanitizePath(dirty)).toBe(SAFE_PATH_DIRS.join(":"));
    expect(sanitizePath("")).toBe(SAFE_PATH_DIRS.join(":"));
    expect(sanitizePath(undefined)).toBe(SAFE_PATH_DIRS.join(":"));
  });

  it("builds an env with no secrets or tokens from the parent process", () => {
    const base = {
      HOME: "/home/me",
      USER: "me",
      LANG: "C",
      AI_API_KEY: "sk-secret",
      OPENAI_API_KEY: "sk-openai",
      ANTHROPIC_API_KEY: "sk-ant",
      GEMINI_API_KEY: "gem",
      FIREBASE_TOKEN: "fb",
      GITHUB_TOKEN: "gh",
      AGORA_TOKEN: "agora",
      RANDOM_SECRET: "nope",
      MY_KEY: "nope",
      PATH: "/home/me/bin:/usr/bin:/bin:.",
    };
    const env = commandEnv(base, base.PATH!);
    expect(env).toEqual({ HOME: "/home/me", USER: "me", LANG: "C", PATH: "/usr/bin:/bin" });
    expect(Object.keys(env).every((k) => !isSecretEnvName(k) || k === "PATH")).toBe(true);
    expect(JSON.stringify(env)).not.toMatch(/sk-|TOKEN|SECRET|KEY|FIREBASE|OPENAI|ANTHROPIC|GEMINI/i);
  });
});

describe("expired / cancelled never run", () => {
  it("only pending may run; expired and cancelled are non-runnable", () => {
    expect(mayRunStatus("pending")).toBe(true);
    for (const status of ["expired", "cancelled", "refused", "succeeded", "failed", "running"]) {
      expect(mayRunStatus(status)).toBe(false);
    }
  });
});

describe("local-only feature gating", () => {
  it("is disabled in cloud and demo, and without panel or commands port", () => {
    expect(commandFeatureEnabled({ runtime: "cloud", hasPanel: true, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "demo", hasPanel: true, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "local", hasPanel: false, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "local", hasPanel: true, commandsPortAttached: false })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "local", hasPanel: true, commandsPortAttached: true })).toBe(true);
  });
});

describe("escape-sequence injection", () => {
  it("strips ANSI and escapes controls so injection cannot fake UI or break JSON", () => {
    const injected = "\u001b[31mAPPROVED\u001b[0m\u001b]0;fake\u0007\n\u001b[2J";
    const safe = plainSafeOutput(injected);
    expect(safe).not.toMatch(/\u001b/);
    expect(safe).not.toContain("\u001b");
    expect(safe).toContain("APPROVED");
    expect(safe).toContain("\\u000a");

    const withLiteral = 'echo \\u001b[31mfake\\x1b';
    expect(escapeCommandText(withLiteral)).toBe("echo \\\\u001b[31mfake\\\\x1b");

    const payload = { status: "expired", output: "ok\u001b[0m", note: "line\r\nbreak" };
    const json = safeJsonStringify(payload);
    expect(json).not.toMatch(/\u001b|\r|\n/);
    expect(() => JSON.parse(json)).not.toThrow();
    expect(JSON.parse(json).output).toContain("\\u001b");
  });
});
