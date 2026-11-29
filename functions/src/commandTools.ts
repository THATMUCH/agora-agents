import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandPort } from "./commandPort.js";

const POLL_MS = 1000;

const reply = (obj: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj) }],
  ...(isError ? { isError: true } : {}),
});

export interface CommandToolContext {
  bot: { id: string; name: string };
  commands: CommandPort;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/** Registered only for a bot the human enabled. Proposing never runs anything. */
export function registerCommandTools(server: McpServer, { bot, commands, now, sleep }: CommandToolContext) {
  server.registerTool(
    "propose_command",
    {
      description:
        "Propose one shell command for the room to run on the human's computer, in the folder the human allowed for you. One line, no tab. Nothing runs unless the human clicks, and the proposal expires after 2 minutes. You learn whether it succeeded; you receive the output only if the human sends it. Pass command_id to keep waiting on a command you already proposed, or to read output sent later.",
      inputSchema: {
        room_id: z.string().min(1).max(128).optional(),
        command: z.string().min(1).max(2000).optional(),
        cwd: z.string().min(1).max(1000).optional(),
        command_id: z.string().min(1).max(80).optional(),
        wait_seconds: z.number().int().min(1).max(25).optional(),
      },
    },
    async (args) => {
      const deadline = now() + (args.wait_seconds ?? 20) * 1000;
      let id = args.command_id;
      if (!id) {
        if (!args.room_id || !args.command || !args.cwd) return reply({ ok: false, error: "Invalid request (room_id, command, cwd)." }, true);
        const proposed = await commands.propose(bot, { roomId: args.room_id, command: args.command, cwd: args.cwd });
        if (!proposed.ok) return reply({ ok: false, error: proposed.error }, true);
        id = proposed.value;
      }
      for (;;) {
        const current = commands.status(bot.id, id);
        if (!current) return reply({ ok: false, error: "Unknown command. It may have been forgotten when the app closed." }, true);
        const waiting = current.status === "pending" || current.status === "running";
        if (!waiting || now() >= deadline) {
          return reply({
            ok: true,
            command_id: id,
            status: current.status,
            ...(current.output !== undefined ? { output: current.output, truncated: !!current.truncated } : {}),
            ...(waiting ? { message: "Still waiting. Call again with command_id." } : {}),
          });
        }
        await sleep(POLL_MS);
      }
    },
  );
}
