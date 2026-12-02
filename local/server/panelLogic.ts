/**
 * Ce que le panneau des commandes montre et ce qu'il a le droit de demander. Rien ici ne dépend d'Electron :
 * `local/desktop/terminalPanel.ts` ne fait que brancher ces décisions à la fenêtre.
 */
import { revealText, type TextPart } from "../../src/data/approvals.js";
import { escapeCommandText, safeOutput } from "./terminalRules.js";
import type { ExtraPath } from "./extraPath.js";
import type { CommandStatus, Terminal } from "./terminal.js";

/** Un bouton « Exécuter » qui vient d'apparaître ne répond pas : un clic déjà parti ne valide rien. */
export const ARM_MS = 1500;

export interface PanelBot {
  id: string;
  name: string;
}

export interface PanelState {
  /** Folders added to the command PATH by the human, shown in full. */
  pathDirs: TextPart[][];
  bots: { id: string; name: TextPart[]; folder: TextPart[] | null }[];
  commands: {
    id: string;
    bot: TextPart[];
    command: TextPart[];
    cwd: TextPart[];
    warnings: string[];
    status: CommandStatus;
    output: string;
    truncated: boolean;
    exitCode: number | null;
    note: string;
    shared: boolean;
    /** Millisecondes avant que « Exécuter » réponde. */
    armedIn: number;
  }[];
}

/** Seule la page du panneau, dans sa propre vue et son cadre principal, peut parler à l'application. */
export function isFromPanel(sender: { samePanel: boolean; mainFrame: boolean; url: string }, pageUrl: string): boolean {
  return sender.samePanel && sender.mainFrame && sender.url === pageUrl;
}

export interface PanelDeps {
  terminal: Terminal;
  /** Les bots de cet ordinateur (jamais les bots distants). */
  bots: () => Promise<PanelBot[]>;
  /** La fenêtre de choix de dossier du système ; null si l'humain renonce. */
  pickFolder: (botName: string) => Promise<string | null>;
  /** The extra PATH folders, and the system folder dialog to add one. Both absent: the setting is not offered. */
  extraPath?: ExtraPath;
  pickPathFolder?: () => Promise<string | null>;
  now?: () => number;
}

export class PanelController {
  /** Depuis quand le panneau est à l'écran ; null = caché. */
  private shownAt: number | null = null;
  private now: () => number;

  constructor(private deps: PanelDeps) {
    this.now = deps.now ?? Date.now;
  }

  get visible() {
    return this.shownAt !== null;
  }

  shown() {
    this.shownAt ??= this.now();
  }

  hidden() {
    this.shownAt = null;
  }

  private armedIn(createdAt: number): number {
    if (this.shownAt === null) return ARM_MS;
    return Math.max(Math.max(createdAt, this.shownAt) + ARM_MS - this.now(), 0);
  }

  async state(): Promise<PanelState> {
    const { terminal } = this.deps;
    const bots = await this.deps.bots();
    return {
      pathDirs: (this.deps.extraPath?.list() ?? []).map((dir) => revealText(dir, true)),
      bots: bots.map((bot) => {
        const folder = terminal.folderOf(bot.id);
        return { id: bot.id, name: revealText(bot.name, true), folder: folder ? revealText(folder, true) : null };
      }),
      commands: terminal.list().map((c) => ({
        id: c.id,
        bot: revealText(c.botName, true),
        command: revealText(c.command, true),
        cwd: revealText(c.cwd, true),
        warnings: c.warnings.map((w) => escapeCommandText(w)),
        status: c.status,
        output: safeOutput(c.output),
        truncated: c.truncated,
        exitCode: c.exitCode,
        note: escapeCommandText(c.note),
        shared: c.shared,
        armedIn: this.armedIn(c.createdAt),
      })),
    };
  }

  /** Une action du panneau. Elle ne reçoit qu'un identifiant : ni commande ni chemin ne viennent de la page. */
  async act(action: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const { terminal } = this.deps;
    const done = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? { ok: true as const } : result);
    switch (action) {
      case "enable": {
        const bot = (await this.deps.bots()).find((b) => b.id === id);
        if (!bot) return { ok: false, error: "Ce bot ne peut pas proposer de commandes." };
        const folder = await this.deps.pickFolder(bot.name);
        return folder ? done(terminal.enable(bot.id, folder)) : { ok: true };
      }
      case "addPath": {
        const { extraPath, pickPathFolder } = this.deps;
        if (!extraPath || !pickPathFolder) return { ok: false, error: "Action inconnue." };
        const folder = await pickPathFolder();
        return folder ? done(extraPath.add(folder)) : { ok: true };
      }
      case "removePath":
        if (!this.deps.extraPath || !/^\d{1,2}$/.test(id)) return { ok: false, error: "Action inconnue." };
        this.deps.extraPath.remove(Number(id));
        return { ok: true };
      case "disable":
        terminal.disable(id);
        return { ok: true };
      case "run": {
        const command = terminal.list().find((c) => c.id === id);
        if (command && this.armedIn(command.createdAt) > 0) return { ok: false, error: "Patiente un instant avant d'exécuter." };
        return done(terminal.run(id));
      }
      case "refuse":
        return done(terminal.refuse(id));
      case "stop":
        return done(terminal.stop(id));
      case "share":
        return done(terminal.share(id));
      default:
        return { ok: false, error: "Action inconnue." };
    }
  }
}
