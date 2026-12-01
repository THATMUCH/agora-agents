import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { commandLogLine } from "./commandLog";
import { commandStatusPayload, commandToolReply } from "./commandReply";
import { commandFeatureEnabled, pathInside, SAFE_PATH_DIRS, safeJsonStringify, sanitizePath } from "./terminalSecurity";

const root = realpathSync(mkdtempSync(join(tmpdir(), "agora-command-relay-")));
const project = join(root, "project");
const outside = join(root, "outside");
mkdirSync(project);
mkdirSync(join(project, "src"));
mkdirSync(outside);
symlinkSync(outside, join(project, "escape-link"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("cloud mode refused at propose_command gate", () => {
  it("commandFeatureEnabled is false for cloud and demo even with panel and port", () => {
    expect(commandFeatureEnabled({ runtime: "cloud", hasPanel: true, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "demo", hasPanel: true, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "local", hasPanel: false, commandsPortAttached: true })).toBe(false);
    expect(commandFeatureEnabled({ runtime: "local", hasPanel: true, commandsPortAttached: false })).toBe(false);
  });
});

describe("cwd escape refused via propose_command paths", () => {
  it("rejects a cwd outside the allowed folder (same check propose_command uses)", () => {
    const allowed = realpathSync(project);
    const nested = realpathSync(join(project, "src"));
    const escaped = realpathSync(join(project, "escape-link"));
    const sibling = realpathSync(outside);

    expect(pathInside(allowed, nested)).toBe(true);
    expect(pathInside(allowed, escaped)).toBe(false);
    expect(pathInside(allowed, sibling)).toBe(false);
    expect(pathInside(allowed, join(allowed, ".."))).toBe(false);
  });
});

describe("JSON escaping of hostile bot-facing output", () => {
  it("safeJsonStringify and commandToolReply escape controls and literal \\u forms", () => {
    const hostile = "ok\u001b[0m\u001b]0;x\u0007 line\r\n \\u001b fake";
    const json = safeJsonStringify({ output: hostile, status: "succeeded" });
    expect(json).not.toMatch(/\u001b|\r|\n/);
    const parsed = JSON.parse(json) as { output: string };
    expect(parsed.output).toContain("\\u001b");
    expect(parsed.output).toContain("\\\\u001b");

    const reply = commandToolReply({ ok: true, output: "a\u001b[31mb" });
    expect(reply.content[0].text).not.toMatch(/\u001b/);
    expect(JSON.parse(reply.content[0].text).output).toContain("\\u001b");
  });
});

describe("expired and cancelled room log lines", () => {
  it("formats expired and cancelled like refused/succeeded without including output", () => {
    const base = { botName: "Atelier", command: "make", cwd: "/w", exitCode: null as number | null, note: "" };
    expect(commandLogLine({ ...base, status: "expired" })).toBe(
      "Terminal · Atelier : « make » dans /w · expirée, rien n'a été lancé",
    );
    expect(commandLogLine({ ...base, status: "cancelled", note: "Bot désactivé." })).toBe(
      "Terminal · Atelier : « make » dans /w · annulée, rien n'a été lancé",
    );
    expect(commandLogLine({ ...base, status: "refused" })).toContain("refusée");
    expect(commandLogLine({ ...base, status: "succeeded", exitCode: 0 })).toContain("réussie (code 0)");
    expect(commandLogLine({ ...base, status: "expired", note: "secret-output" })).not.toContain("secret-output");
  });
});

describe("exitCode in MCP reply for every terminal state", () => {
  it("commandStatusPayload always includes status and exitCode", () => {
    for (const status of ["pending", "running", "refused", "expired", "cancelled", "succeeded", "failed"] as const) {
      const payload = commandStatusPayload({
        commandId: "c1",
        status,
        exitCode: status === "succeeded" ? 0 : status === "failed" ? 2 : null,
      });
      expect(payload.ok).toBe(true);
      expect(payload.command_id).toBe("c1");
      expect(payload.status).toBe(status);
      expect(Object.prototype.hasOwnProperty.call(payload, "exitCode")).toBe(true);
    }
    const withOut = commandStatusPayload({
      commandId: "c2",
      status: "succeeded",
      exitCode: 0,
      output: "hi\u001b[0m",
      truncated: false,
    });
    const text = commandToolReply(withOut).content[0].text;
    const body = JSON.parse(text) as { exitCode: number; output: string };
    expect(body.exitCode).toBe(0);
    expect(body.output).toContain("\\u001b");
  });
});

describe("Homebrew PATH allow-list", () => {
  it("keeps /opt/homebrew/bin and /usr/local/bin and drops everything else", () => {
    expect(SAFE_PATH_DIRS).toEqual(["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"]);
    expect(sanitizePath("/opt/homebrew/bin:/usr/local/bin:/evil:/home/me/bin")).toBe("/opt/homebrew/bin:/usr/local/bin");
    expect(sanitizePath("/tmp/x:/opt/homebrew/bin")).toBe("/opt/homebrew/bin");
    expect(sanitizePath("")).toBe(SAFE_PATH_DIRS.join(":"));
  });
});
