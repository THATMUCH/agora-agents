/**
 * Commands the room runs on behalf of a bot after a human click (docs/TERMINAL.md).
 * Only the local desktop build with its panel provides this port: the hosted version and the
 * remote-bot door never do, so the tools do not exist there.
 */
export interface CommandOutcome {
  id: string;
  status: "pending" | "running" | "refused" | "expired" | "cancelled" | "succeeded" | "failed";
  /** Always present; null while pending/running or when the process never started. */
  exitCode: number | null;
  /** Present only when the human shared it. */
  output?: string;
  truncated?: boolean;
}

export interface CommandPort {
  /** True when this bot may propose commands: a bot of this computer, enabled by the human. */
  isEnabled(botId: string): Promise<boolean>;
  propose(
    bot: { id: string; name: string },
    input: { roomId: string; command: string; cwd?: string },
  ): Promise<{ ok: true; value: string } | { ok: false; error: string }>;
  status(botId: string, id: string): CommandOutcome | null;
}
