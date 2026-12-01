/**
 * Link between bots and the command engine: who may propose, in which room, and the room journal line.
 * Output is never written to the room.
 */
import type { CommandPort } from "../../functions/src/commandPort.js";
import { inRoom } from "../../functions/src/membership.js";
import { commandLogLine } from "../../src/data/commandLog.js";
import type { Agents } from "./agents.js";
import type { DocDb } from "./db.js";
import type { PanelCommand, Terminal } from "./terminal.js";
import { LOCAL_UID } from "./uiApi.js";

const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Room journal line for a command that was run, refused, expired, or cancelled. */
export function logLine(c: PanelCommand): string {
  return commandLogLine(c);
}

export class BotCommands implements CommandPort {
  /** command id → room where it was proposed. In memory, like the queue. */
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

  async propose(bot: { id: string; name: string }, input: { roomId: string; command: string; cwd?: string }) {
    if (!(await this.isEnabled(bot.id))) return { ok: false as const, error: "Les commandes ne sont pas activées pour ce bot." };
    const room = ROOM_ID.test(input.roomId) ? this.db.read(`rooms/${input.roomId}`) : null;
    if (!room || room.ownerUid !== LOCAL_UID || !inRoom(room.botIds, bot.id)) {
      return { ok: false as const, error: "Salon inconnu, ou ce bot n'en fait pas partie." };
    }
    const proposed = this.terminal.propose({
      botId: bot.id,
      botName: bot.name,
      command: input.command,
      cwd: input.cwd,
    });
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
    // A system message gives the floor to nobody.
    await this.db.collection(`rooms/${roomId}/messages`).add({
      authorId: command.botId,
      kind: "system",
      text: logLine(command),
      ts: Date.now(),
    });
  }
}
