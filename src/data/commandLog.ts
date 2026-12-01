/**
 * Room system-line for a settled bot command (French UI copy). Never includes output.
 * Used by the local BotCommands journal; kept pure for Vitest.
 */
export interface CommandLogFields {
  botName: string;
  command: string;
  cwd: string;
  status: "refused" | "expired" | "cancelled" | "succeeded" | "failed" | string;
  exitCode: number | null;
  note: string;
}

/** One room log line for a command that reached a terminal state. */
export function commandLogLine(c: CommandLogFields): string {
  const outcome =
    c.status === "refused"
      ? "refusée, rien n'a été lancé"
      : c.status === "expired"
        ? "expirée, rien n'a été lancé"
        : c.status === "cancelled"
          ? "annulée, rien n'a été lancé"
          : c.status === "succeeded"
            ? "réussie (code 0)"
            : `échouée${c.exitCode === null ? "" : ` (code ${c.exitCode})`}${c.note ? ` : ${c.note}` : ""}`;
  return `Terminal · ${c.botName} : « ${c.command} » dans ${c.cwd} · ${outcome}`;
}
