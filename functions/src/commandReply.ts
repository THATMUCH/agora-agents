/**
 * Bot-facing MCP replies for propose_command: every terminal state carries status + exitCode,
 * and string leaves are escaped so control characters and literal \u forms stay inert.
 */
import { safeJsonStringify } from "./terminalSecurity.js";

export type CommandReplyStatus =
  | "pending"
  | "running"
  | "refused"
  | "expired"
  | "cancelled"
  | "succeeded"
  | "failed";

export interface CommandReplyInput {
  commandId: string;
  status: CommandReplyStatus;
  /** Present for every status (null while pending/running or when never started). */
  exitCode: number | null;
  output?: string;
  truncated?: boolean;
  waiting?: boolean;
}

/** Shape returned to the bot for any terminal status. */
export function commandStatusPayload(input: CommandReplyInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ok: true,
    command_id: input.commandId,
    status: input.status,
    exitCode: input.exitCode,
  };
  if (input.output !== undefined) {
    body.output = input.output;
    body.truncated = !!input.truncated;
  }
  if (input.waiting) body.message = "Still waiting. Call again with command_id.";
  return body;
}

/** MCP tool content: JSON text with every string leaf passed through safeJsonStringify's escaping. */
export function commandToolReply(obj: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: safeJsonStringify(obj) }],
    ...(isError ? { isError: true } : {}),
  };
}
