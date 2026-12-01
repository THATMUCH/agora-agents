import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandOutcome, CommandPort } from "./commandPort.js";
import { registerCommandTools } from "./commandTools.js";

function mockPort(overrides: Partial<CommandPort> & { outcomes?: Map<string, CommandOutcome> } = {}): CommandPort & { proposed: { cwd?: string }[] } {
  const proposed: { cwd?: string }[] = [];
  const outcomes = overrides.outcomes ?? new Map<string, CommandOutcome>();
  return {
    proposed,
    async isEnabled() {
      return true;
    },
    async propose(_bot, input) {
      proposed.push({ cwd: input.cwd });
      if (input.cwd === "/etc" || input.cwd?.includes("..")) {
        return { ok: false as const, error: "Refusé : ce dossier est en dehors de celui autorisé pour ce bot." };
      }
      const id = `cmd-${proposed.length}`;
      outcomes.set(id, { id, status: "pending", exitCode: null });
      return { ok: true as const, value: id };
    },
    status(_botId, id) {
      return outcomes.get(id) ?? null;
    },
    ...overrides,
  };
}

async function connect(port: CommandPort, featureEnabled: boolean) {
  let t = 0;
  const server = new McpServer({ name: "test", version: "1" });
  registerCommandTools(server, {
    bot: { id: "bot1", name: "Atelier" },
    commands: port,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    featureEnabled,
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const call = async (c: Client, args: Record<string, unknown>) => {
  const r = (await c.callTool({ name: "propose_command", arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { body: JSON.parse(r.content[0].text), raw: r.content[0].text, isError: !!r.isError };
};

test("propose_command refuses when commandFeatureEnabled gate is off (cloud/demo)", async () => {
  const port = mockPort();
  const c = await connect(port, false);
  const { body, isError } = await call(c, { room_id: "r1", command: "echo hi" });
  assert.equal(isError, true);
  assert.equal(body.ok, false);
  assert.match(String(body.error), /not available/i);
  assert.equal(port.proposed.length, 0);
});

test("propose_command refuses cwd escape and accepts omitted cwd", async () => {
  const port = mockPort();
  const c = await connect(port, true);
  const bad = await call(c, { room_id: "r1", command: "echo x", cwd: "/etc" });
  assert.equal(bad.isError, true);
  assert.equal(bad.body.ok, false);
  assert.match(String(bad.body.error), /dehors|outside|Refusé/i);

  const ok = await call(c, { room_id: "r1", command: "echo x", wait_seconds: 1 });
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.status, "pending");
  assert.equal(ok.body.exitCode, null);
  assert.equal(port.proposed[1]?.cwd, undefined);
});

test("propose_command reply includes exitCode and escapes hostile output", async () => {
  const outcomes = new Map<string, CommandOutcome>();
  const port = mockPort({
    outcomes,
    async propose() {
      outcomes.set("done", {
        id: "done",
        status: "succeeded",
        exitCode: 0,
        output: "ok\u001b[31mSECRET\u001b[0m\\u001b",
        truncated: false,
      });
      return { ok: true as const, value: "done" };
    },
  });
  const c = await connect(port, true);
  const { body, raw } = await call(c, { room_id: "r1", command: "echo x" });
  assert.equal(body.status, "succeeded");
  assert.equal(body.exitCode, 0);
  assert.doesNotMatch(raw, /\u001b/);
  assert.match(raw, /\\u001b/);
  assert.match(String(body.output), /\\u001b/);
  assert.equal(typeof body.output, "string");
});
