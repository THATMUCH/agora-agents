/**
 * Les commandes proposées par les bots : une file en mémoire et leur exécution (docs/TERMINAL.md).
 *
 * Une commande ne démarre que par `run`, que seul le panneau de l'application appellera : rien ici ne lit la base du
 * salon, donc aucune « autorisation » écrite sur le disque ne peut lancer quoi que ce soit. Rien n'est enregistré :
 * à la fermeture, les bots activés et les commandes sont oubliés.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { commandWarnings } from "../../src/data/approvals.js";
import { checkCommand, commandEnv, folderWithin, outputForBot, realFolder, type Checked } from "./terminalRules.js";

export interface TerminalLimits {
  /** Sans clic dans ce délai, la proposition expire. */
  pendingMs: number;
  runMs: number;
  outputBytes: number;
  /** Au plus `perWindow` propositions par bot sur `windowMs`. */
  perWindow: number;
  windowMs: number;
  /** Délai laissé à une commande arrêtée avant de la tuer, et à sa sortie pour finir d'arriver. */
  graceMs: number;
}

export const TERMINAL_LIMITS: TerminalLimits = {
  pendingMs: 2 * 60_000,
  runMs: 2 * 60_000,
  outputBytes: 100 * 1024,
  perWindow: 10,
  windowMs: 10 * 60_000,
  graceMs: 1000,
};

/** Éléments terminés gardés pour l'affichage. */
const HISTORY = 20;

export type CommandStatus = "pending" | "running" | "refused" | "expired" | "cancelled" | "succeeded" | "failed";

/** Ce que voit le panneau : tout. */
export interface PanelCommand {
  id: string;
  botId: string;
  botName: string;
  command: string;
  cwd: string;
  warnings: string[];
  status: CommandStatus;
  createdAt: number;
  expiresAt: number;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  /** Pourquoi la commande s'est arrêtée, quand ce n'est pas d'elle-même. */
  note: string;
  shared: boolean;
}

/** Ce que reçoit le bot : le sort de sa commande ; la sortie seulement si l'humain l'a envoyée. */
export interface BotCommand {
  id: string;
  status: CommandStatus;
  output?: string;
  truncated?: boolean;
}

interface Entry extends PanelCommand {
  child?: ChildProcess;
  finish?: (reason: string) => void;
}

export interface TerminalOptions {
  /** Environnement de départ ; seules quelques variables en sont gardées. */
  env: Record<string, string | undefined>;
  /** PATH donné aux commandes. */
  path: () => string;
  platform?: NodeJS.Platform;
  now?: () => number;
  limits?: Partial<TerminalLimits>;
}

const refused = (error: string): { ok: false; error: string } => ({ ok: false, error });
const open = (status: CommandStatus) => status === "pending" || status === "running";

export class Terminal {
  readonly available: boolean;
  private limits: TerminalLimits;
  private now: () => number;
  /** Bot activé → chemin réel de son dossier. */
  private folders = new Map<string, string>();
  private entries: Entry[] = [];
  private proposed = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private settledListeners = new Set<(command: PanelCommand) => void>();
  private timers = new Set<NodeJS.Timeout>();

  constructor(private options: TerminalOptions) {
    // Windows n'a ni `/bin/sh` ni les groupes de processus utilisés ici : la fonction n'y est pas proposée.
    this.available = (options.platform ?? process.platform) !== "win32";
    this.limits = { ...TERMINAL_LIMITS, ...options.limits };
    this.now = options.now ?? Date.now;
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Prévenu une fois quand une commande est refusée ou terminée : pour le journal du salon. */
  onSettled(listener: (command: PanelCommand) => void) {
    this.settledListeners.add(listener);
    return () => void this.settledListeners.delete(listener);
  }

  private settled(entry: Entry) {
    this.settledListeners.forEach((listener) => listener(view(entry)));
  }

  private changed() {
    this.listeners.forEach((listener) => listener());
  }

  private later(ms: number, task: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      task();
    }, ms);
    timer.unref();
    this.timers.add(timer);
    return timer;
  }

  /** Active un bot dans un dossier, choisi par l'humain. Ses commandes d'avant sont annulées. */
  enable(botId: string, folder: string): Checked<string> {
    if (!this.available) return refused("Les commandes ne sont pas proposées sur ce système.");
    const real = realFolder(folder);
    if (!real.ok) return real;
    this.disable(botId);
    this.folders.set(botId, real.value);
    this.changed();
    return real;
  }

  disable(botId: string) {
    this.folders.delete(botId);
    for (const entry of this.entries) {
      if (entry.botId !== botId) continue;
      if (entry.status === "pending") Object.assign(entry, { status: "cancelled", note: "Bot désactivé." });
      else if (entry.status === "running") entry.finish?.("Bot désactivé.");
    }
    this.changed();
  }

  folderOf(botId: string): string | null {
    return this.folders.get(botId) ?? null;
  }

  private expire() {
    const now = this.now();
    let any = false;
    for (const entry of this.entries) {
      if (entry.status === "pending" && entry.expiresAt <= now) {
        entry.status = "expired";
        any = true;
      }
    }
    if (any) this.changed();
  }

  /** Un bot propose une commande. Elle attend le clic de l'humain ; rien ne démarre ici. */
  propose(input: { botId: string; botName: string; command: unknown; cwd: unknown }): Checked<string> {
    this.expire();
    const allowed = this.folders.get(input.botId);
    if (!allowed) return refused("Les commandes ne sont pas activées pour ce bot.");
    if (this.entries.some((e) => e.botId === input.botId && open(e.status))) return refused("Une de tes commandes attend déjà ou tourne encore.");
    const command = checkCommand(input.command);
    if (!command.ok) return command;
    const cwd = folderWithin(allowed, input.cwd);
    if (!cwd.ok) return cwd;
    const now = this.now();
    const recent = (this.proposed.get(input.botId) ?? []).filter((at) => at > now - this.limits.windowMs);
    if (recent.length >= this.limits.perWindow) return refused("Trop de propositions en peu de temps. Réessaie plus tard.");
    this.proposed.set(input.botId, [...recent, now]);
    const entry: Entry = {
      id: randomUUID(),
      botId: input.botId,
      botName: input.botName,
      command: command.value,
      cwd: cwd.value,
      warnings: commandWarnings(command.value, cwd.value),
      status: "pending",
      createdAt: now,
      expiresAt: now + this.limits.pendingMs,
      exitCode: null,
      output: "",
      truncated: false,
      note: "",
      shared: false,
    };
    const done = this.entries.filter((e) => !open(e.status)).slice(-HISTORY);
    this.entries = [...this.entries.filter((e) => open(e.status) || done.includes(e)), entry];
    this.later(this.limits.pendingMs, () => this.expire());
    this.changed();
    return { ok: true, value: entry.id };
  }

  /** Les commandes pour le panneau, la plus ancienne d'abord (copies : le panneau ne peut rien modifier). */
  list(): PanelCommand[] {
    this.expire();
    return this.entries.map(view);
  }

  statusFor(botId: string, id: string): BotCommand | null {
    this.expire();
    const entry = this.entries.find((e) => e.id === id && e.botId === botId);
    if (!entry) return null;
    if (!entry.shared) return { id, status: entry.status };
    const output = outputForBot(entry.output);
    return output.ok ? { id, status: entry.status, output: output.value, truncated: entry.truncated } : { id, status: entry.status };
  }

  private pending(id: string): Checked<Entry> {
    this.expire();
    const entry = this.entries.find((e) => e.id === id);
    return entry?.status === "pending" ? { ok: true, value: entry } : refused("Cette commande n'est plus en attente.");
  }

  refuse(id: string): Checked<null> {
    const found = this.pending(id);
    if (!found.ok) return found;
    found.value.status = "refused";
    this.settled(found.value);
    this.changed();
    return { ok: true, value: null };
  }

  /**
   * Le clic de l'humain : lance exactement la chaîne affichée, une seule fois. Le panneau n'envoie qu'un identifiant,
   * il ne peut pas remplacer la commande ni le dossier.
   */
  run(id: string): Checked<null> {
    const found = this.pending(id);
    if (!found.ok) return found;
    const entry = found.value;
    if (this.entries.some((e) => e.status === "running")) return refused("Une autre commande tourne : attends sa fin ou arrête-la.");
    // Revérifié au dernier moment : le dossier a pu être remplacé par un lien depuis la proposition.
    const allowed = this.folders.get(entry.botId);
    const cwd = allowed ? folderWithin(allowed, entry.cwd) : null;
    if (!cwd?.ok || cwd.value !== entry.cwd) {
      Object.assign(entry, { status: "cancelled", note: "Le dossier a changé depuis la proposition." });
      this.changed();
      return refused(entry.note);
    }
    this.start(entry);
    return { ok: true, value: null };
  }

  private start(entry: Entry) {
    // `sh -c` non interactif ne lit aucun de tes fichiers de démarrage. `detached` : un groupe de processus à elle, qu'on arrête en entier.
    const child = spawn("/bin/sh", ["-c", entry.command], {
      cwd: entry.cwd,
      env: commandEnv(this.options.env, this.options.path()),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    entry.status = "running";
    entry.child = child;

    let size = 0;
    const decoders = [new TextDecoder(), new TextDecoder()];
    [child.stdout!, child.stderr!].forEach((stream, i) => {
      stream.on("data", (chunk: Buffer) => {
        const kept = chunk.subarray(0, Math.max(this.limits.outputBytes - size, 0));
        size += kept.length;
        if (kept.length < chunk.length) entry.truncated = true;
        if (kept.length === 0) return;
        entry.output += decoders[i].decode(kept, { stream: true });
        this.changed();
      });
    });

    let forced: NodeJS.Timeout | undefined;
    const timeout = this.later(this.limits.runMs, () => entry.finish?.("Arrêtée : durée maximale atteinte."));
    entry.finish = (reason) => {
      if (entry.note) return;
      entry.note = reason;
      signal(child, "SIGTERM");
      forced = this.later(this.limits.graceMs, () => signal(child, "SIGKILL"));
    };

    const end = (code: number | null) => {
      if (entry.status !== "running") return;
      clearTimeout(timeout);
      clearTimeout(forced);
      // Ce que la commande a laissé tourner derrière elle dans son groupe s'arrête avec elle.
      signal(child, "SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
      entry.exitCode = code;
      entry.status = code === 0 && !entry.note ? "succeeded" : "failed";
      delete entry.child;
      delete entry.finish;
      this.settled(entry);
      this.changed();
    };
    child.on("error", () => {
      entry.note ||= "La commande n'a pas pu démarrer.";
      end(null);
    });
    child.on("close", (code) => end(code));
    // Un processus détaché peut garder la sortie ouverte : on ne l'attend pas indéfiniment.
    child.on("exit", (code) => void this.later(this.limits.graceMs, () => end(code)));
    this.changed();
  }

  stop(id: string): Checked<null> {
    const entry = this.entries.find((e) => e.id === id);
    if (entry?.status !== "running") return refused("Cette commande ne tourne pas.");
    entry.finish?.("Arrêtée à ta demande.");
    return { ok: true, value: null };
  }

  /** Envoie la sortie d'une commande terminée au bot qui l'a proposée : un geste séparé de l'exécution. */
  share(id: string): Checked<null> {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry || (entry.status !== "succeeded" && entry.status !== "failed")) return refused("La sortie s'envoie une fois la commande terminée.");
    const output = outputForBot(entry.output);
    if (!output.ok) return output;
    entry.shared = true;
    this.changed();
    return { ok: true, value: null };
  }

  /** Fermeture de l'application : tout ce qui tourne est tué, tout est oublié. */
  close() {
    for (const entry of this.entries) if (entry.child) signal(entry.child, "SIGKILL");
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.entries = [];
    this.folders.clear();
    this.proposed.clear();
    this.listeners.clear();
    this.settledListeners.clear();
  }
}

/** Une copie sans le processus : ce qu'on peut montrer. */
const view = ({ child: _child, finish: _finish, ...shown }: Entry): PanelCommand => ({ ...shown, warnings: [...shown.warnings] });

/** Signal au groupe de processus entier ; sans effet s'il n'en reste rien. */
function signal(child: ChildProcess, name: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, name);
  } catch {}
}
