/**
 * Les commandes que le salon lance à la place d'un bot, après un clic de l'humain (docs/TERMINAL.md).
 * Seule la version locale avec son panneau fournit cet accès : la version hébergée et la porte des bots distants
 * ne l'ont jamais, et les outils n'y existent donc pas.
 */
export interface CommandOutcome {
  id: string;
  status: "pending" | "running" | "refused" | "expired" | "cancelled" | "succeeded" | "failed";
  /** Présent seulement si l'humain l'a envoyée. */
  output?: string;
  truncated?: boolean;
}

export interface CommandPort {
  /** Vrai si ce bot peut proposer des commandes : un bot de cet ordinateur, activé par l'humain. */
  isEnabled(botId: string): Promise<boolean>;
  propose(bot: { id: string; name: string }, input: { roomId: string; command: string; cwd: string }): Promise<{ ok: true; value: string } | { ok: false; error: string }>;
  status(botId: string, id: string): CommandOutcome | null;
}
