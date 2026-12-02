/**
 * Bot-proposed commands: an in-memory queue and their execution (docs/TERMINAL.md).
 *
 * A command starts only through `run`, which only the app panel will call: nothing here reads the
 * room database, so a stored "allowed" status can never start anything. Settled outcomes are
 * recorded in memory (including expired and cancelled) so callers can log and relay them; nothing
 * is written to disk. On close, enabled bots and commands are forgotten.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { commandWarnings } from "../../src/data/approvals.js";
import { mayRunStatus } from "../../functions/src/terminalSecurity.js";
import { checkCommand, commandEnv, folderWithin, outputForBot, realFolder, type Checked } from "./terminalRules.js";

export interface TerminalLimits {
  /** Without a click within this delay, the proposal expires. */
  pendingMs: number;
  runMs: number;
  outputBytes: number;
  /** At most `perWindow` proposals per bot over `windowMs`. */
  perWindow: number;
  windowMs: number;
  /** Grace after stop before SIGKILL, and for remaining output to arrive. */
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

/** Finished entries kept for display. */
const HISTORY = 20;

export type CommandStatus = "pending" | "running" | "refused" | "expired" | "cancelled" | "succeeded" | "failed";

const TERMINAL = new Set<CommandStatus>(["refused", "expired", "cancelled", "succeeded", "failed"]);

/** What the panel sees: everything. */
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
  /** Why the command stopped, when it did not finish on its own. */
  note: string;
  shared: boolean;
}

/** What the bot receives: the outcome; output only when the human shared it. */
export interface BotCommand {
  id: string;
  status: CommandStatus;
  /** Always set; null while pending/running or when the process never started. */
  exitCode: number | null;
  output?: string;
  truncated?: boolean;
}

interface Entry extends PanelCommand {
  child?: ChildProcess;
  finish?: (reason: string) => void;
  /** Settled listener already notified for this entry. */
  reported?: boolean;
}

export interface TerminalOptions {
  /** Starting environment; only a few variables are kept. */
  env: Record<string, string | undefined>;
  /** PATH candidate for commands (sanitized before use). */
  path: () => string;
  /** Extra folders the human added (checked again when a command starts). */
  extraPath?: () => readonly string[];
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
  /** Enabled bot → real path of its folder. */
  private folders = new Map<string, string>();
  private entries: Entry[] = [];
  private proposed = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private settledListeners = new Set<(command: PanelCommand) => void>();
  /** In-memory audit of every command that reached a terminal state. */
  private audit: PanelCommand[] = [];
  private timers = new Set<NodeJS.Timeout>();

  constructor(private options: TerminalOptions) {
    // Windows has neither `/bin/sh` nor the process groups used here: the feature is not offered.
    this.available = (options.platform ?? process.platform) !== "win32";
    this.limits = { ...TERMINAL_LIMITS, ...options.limits };
    this.now = options.now ?? Date.now;
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Fired once when a command reaches a terminal state (including expired and cancelled). */
  onSettled(listener: (command: PanelCommand) => void) {
    this.settledListeners.add(listener);
    return () => void this.settledListeners.delete(listener);
  }

  /** Snapshot of settled commands (for tests and local logging). */
  settledLog(): PanelCommand[] {
    this.expire();
    return this.audit.map((c) => ({ ...c, warnings: [...c.warnings] }));
  }

  private settle(entry: Entry) {
    if (entry.reported || !TERMINAL.has(entry.status)) return;
    entry.reported = true;
    const copy = view(entry);
    this.audit.push(copy);
    if (this.audit.length > HISTORY * 2) this.audit = this.audit.slice(-HISTORY * 2);
    this.settledListeners.forEach((listener) => listener(copy));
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

  /** Enable a bot in a folder chosen by the human. Its earlier commands are cancelled. */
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
      if (entry.status === "pending") {
        Object.assign(entry, { status: "cancelled", note: "Bot désactivé." });
        this.settle(entry);
      } else if (entry.status === "running") entry.finish?.("Bot désactivé.");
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
        entry.note ||= "Délai dépassé, rien n'a été lancé.";
        this.settle(entry);
        any = true;
      }
    }
    if (any) this.changed();
  }

  /** A bot proposes a command. It waits for the human's click; nothing starts here. */
  propose(input: { botId: string; botName: string; command: unknown; cwd?: unknown }): Checked<string> {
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

  /** Commands for the panel, oldest first (copies: the panel cannot mutate them). */
  list(): PanelCommand[] {
    this.expire();
    return this.entries.map(view);
  }

  statusFor(botId: string, id: string): BotCommand | null {
    this.expire();
    const entry = this.entries.find((e) => e.id === id && e.botId === botId);
    if (!entry) return null;
    const base: BotCommand = { id, status: entry.status, exitCode: entry.exitCode };
    if (!entry.shared) return base;
    const output = outputForBot(entry.output);
    return output.ok ? { ...base, output: output.value, truncated: entry.truncated } : base;
  }

  private pending(id: string): Checked<Entry> {
    this.expire();
    const entry = this.entries.find((e) => e.id === id);
    if (!entry || !mayRunStatus(entry.status)) return refused("Cette commande n'est plus en attente.");
    return { ok: true, value: entry };
  }

  refuse(id: string): Checked<null> {
    const found = this.pending(id);
    if (!found.ok) return found;
    found.value.status = "refused";
    this.settle(found.value);
    this.changed();
    return { ok: true, value: null };
  }

  /**
   * The human's click: runs exactly the displayed string, once. The panel only sends an id; it
   * cannot replace the command or the folder. Expired and cancelled never reach here as pending.
   */
  run(id: string): Checked<null> {
    const found = this.pending(id);
    if (!found.ok) return found;
    const entry = found.value;
    if (this.entries.some((e) => e.status === "running")) return refused("Une autre commande tourne : attends sa fin ou arrête-la.");
    // Re-checked at the last moment: the folder may have been replaced by a link since the proposal.
    const allowed = this.folders.get(entry.botId);
    const cwd = allowed ? folderWithin(allowed, entry.cwd) : null;
    if (!cwd?.ok || cwd.value !== entry.cwd) {
      Object.assign(entry, { status: "cancelled", note: "Le dossier a changé depuis la proposition." });
      this.settle(entry);
      this.changed();
      return refused(entry.note);
    }
    this.start(entry);
    return { ok: true, value: null };
  }

  private start(entry: Entry) {
    // Non-interactive `sh -c` reads none of the user's startup files. `detached`: its own process group, stopped as a whole.
    const child = spawn("/bin/sh", ["-c", entry.command], {
      cwd: entry.cwd,
      env: commandEnv(this.options.env, this.options.path(), this.options.extraPath?.() ?? []),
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
      // Anything the command left running in its group stops with it.
      signal(child, "SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
      entry.exitCode = code;
      entry.status = code === 0 && !entry.note ? "succeeded" : "failed";
      delete entry.child;
      delete entry.finish;
      this.settle(entry);
      this.changed();
    };
    child.on("error", () => {
      entry.note ||= "La commande n'a pas pu démarrer.";
      end(null);
    });
    child.on("close", (code) => end(code));
    // A detached process can keep stdout open: do not wait forever.
    child.on("exit", (code) => void this.later(this.limits.graceMs, () => end(code)));
    this.changed();
  }

  stop(id: string): Checked<null> {
    const entry = this.entries.find((e) => e.id === id);
    if (entry?.status !== "running") return refused("Cette commande ne tourne pas.");
    entry.finish?.("Arrêtée à ta demande.");
    return { ok: true, value: null };
  }

  /** Send the output of a finished command to the proposing bot: a separate gesture from running. */
  share(id: string): Checked<null> {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry || (entry.status !== "succeeded" && entry.status !== "failed")) return refused("La sortie s'envoie une fois la commande terminée.");
    const output = outputForBot(entry.output);
    if (!output.ok) return output;
    entry.shared = true;
    this.changed();
    return { ok: true, value: null };
  }

  /** App close: kill anything running, forget everything. */
  close() {
    for (const entry of this.entries) if (entry.child) signal(entry.child, "SIGKILL");
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.entries = [];
    this.folders.clear();
    this.proposed.clear();
    this.listeners.clear();
    this.settledListeners.clear();
    this.audit = [];
  }
}

/** A copy without the process: what can be shown. */
const view = ({ child: _child, finish: _finish, reported: _reported, ...shown }: Entry): PanelCommand => ({ ...shown, warnings: [...shown.warnings] });

/** Signal the whole process group; no-op if nothing remains. */
function signal(child: ChildProcess, name: NodeJS.Signals) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, name);
  } catch {}
}
