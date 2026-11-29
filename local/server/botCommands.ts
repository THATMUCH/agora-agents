/**
 * Le lien entre les bots et le moteur des commandes : qui peut proposer, dans quel salon, et la trace laissée au salon.
 * La sortie n'est jamais écrite dans le salon.
 */
import type { CommandPort } from "../../functions/src/commandPort.js";
import { inRoom } from "../../functions/src/membership.js";
import type { Agents } from "./agents.js";
import type { DocDb } from "./db.js";
import type { PanelCommand, Terminal } from "./terminal.js";
import { LOCAL_UID } from "./uiApi.js";

const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** La ligne laissée dans le salon pour une commande lancée ou refusée. */
export function logLine(c: PanelCommand): string {
  const outcome =
    c.status === "refused"
      ? "refusée, rien n'a été lancé"
      : c.status === "succeeded"
        ? "réussie (code 0)"
        : `échouée${c.exitCode === null ? "" : ` (code ${c.exitCode})`}${c.note ? ` : ${c.note}` : ""}`;
  return `Terminal · ${c.botName} : « ${c.command} » dans ${c.cwd} · ${outcome}`;
}

export class BotCommands implements CommandPort {
  /** Commande → salon où elle a été proposée. En mémoire, comme la file. */
  private rooms = new Map<string, string>();

  constructor(
    private db: DocDb,
    private agents: Agents,
    private terminal: Terminal,
  ) {
    terminal.onSettled((command) => void this.log(command).catch((e) => console.error("Journal des commandes", e)));
  }

  async isEnabled(botId: string): Promise<boolean> {
    return this.terminal.folderOf(botId) !== null && !(await this.agents.isRemote(botId));
  }

  async propose(bot: { id: string; name: string }, input: { roomId: string; command: string; cwd: string }) {
    if (!(await this.isEnabled(bot.id))) return { ok: false as const, error: "Les commandes ne sont pas activées pour ce bot." };
    const room = ROOM_ID.test(input.roomId) ? this.db.read(`rooms/${input.roomId}`) : null;
    if (!room || room.ownerUid !== LOCAL_UID || !inRoom(room.botIds, bot.id)) return { ok: false as const, error: "Salon inconnu, ou ce bot n'en fait pas partie." };
    const proposed = this.terminal.propose({ botId: bot.id, botName: bot.name, command: input.command, cwd: input.cwd });
    if (proposed.ok) this.rooms.set(proposed.value, input.roomId);
    return proposed;
  }

  status(botId: string, id: string) {
    return this.terminal.statusFor(botId, id);
  }

  private async log(command: PanelCommand) {
    const roomId = this.rooms.get(command.id);
    if (!roomId) return;
    this.rooms.delete(command.id);
    // Un message « système » ne donne la parole à personne.
    await this.db.collection(`rooms/${roomId}/messages`).add({ authorId: command.botId, kind: "system", text: logLine(command), ts: Date.now() });
  }
}
