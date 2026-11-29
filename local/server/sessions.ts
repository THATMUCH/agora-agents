/**
 * Les écoutes lancées par l'application : une session d'IA en arrière-plan, dans un dossier vide, qui n'a que les outils
 * du salon. Son jeton est créé au démarrage et révoqué à l'arrêt. Tout s'arrête après un temps sans activité dans le
 * salon, car une écoute consomme l'abonnement même quand personne n'écrit.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listeningPrompt } from "../../src/data/connectGuides.js";
import type { IssuedAgent } from "./agents.js";

export const SERVER = "agora-app";
export const IDLE_STOP_MS = 30 * 60 * 1000;
const RESTART_WINDOW_MS = 10 * 60 * 1000;
const MAX_RESTARTS = 5;

export type SessionState = "off" | "starting" | "on" | "error";
export interface SessionView {
  state: SessionState;
  name: string;
  message: string;
}

export interface ListeningKind {
  /** Programme à lancer et ses arguments ; le jeton arrive par la variable AGORA_TOKEN, jamais en argument. */
  command(context: { dir: string; mcpUrl: string; prompt: string }): { program: string; args: string[]; env?: Record<string, string> };
}

/** Claude Code : aucun outil intégré (ni fichiers, ni commandes, ni web), le seul serveur MCP est le salon. */
export const claudeKind = (program: string): ListeningKind => ({
  command({ dir, mcpUrl, prompt }) {
    const config = join(dir, "mcp.json");
    writeFileSync(config, JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer ${AGORA_TOKEN}" } } } }), { mode: 0o600 });
    return {
      program,
      args: ["-p", prompt, "--model", "sonnet", "--tools", "", "--mcp-config", config, "--strict-mcp-config", "--allowedTools", `mcp__${SERVER}`, "--permission-mode", "dontAsk", "--disable-slash-commands", "--no-session-persistence", "--setting-sources", ""],
    };
  },
});

/** Ce qu'on peut montrer d'une erreur : la dernière ligne utile, sans jeton. */
export const readableError = (output: string) =>
  (output.trim().split("\n").filter(Boolean).at(-1) ?? "").replace(/s(ab|ac|al|ar)_[0-9a-f]+/g, "…").slice(0, 200);

interface Running {
  kind: string;
  name: string;
  token: string;
  child: ChildProcess;
}

export interface SessionsOptions {
  dir: string;
  mcpUrl: string;
  kinds: Record<string, ListeningKind>;
  issue: (name: string) => Promise<IssuedAgent>;
  revoke: (token: string) => Promise<void>;
  /** Environnement de base des sessions (PATH du terminal, dossier personnel). */
  env: Record<string, string>;
  idleMs?: number;
  restartDelayMs?: number;
  onChange?: () => void;
}

export class Sessions {
  private running = new Map<string, Running>();
  private views = new Map<string, SessionView>();
  private restarts = new Map<string, number[]>();
  private idle: NodeJS.Timeout | null = null;

  constructor(private options: SessionsOptions) {}

  view(kind: string): SessionView {
    return this.views.get(kind) ?? { state: "off", name: "", message: "" };
  }

  private set(kind: string, view: SessionView) {
    this.views.set(kind, view);
    this.options.onChange?.();
  }

  async start(kind: string, name: string): Promise<void> {
    if (!this.options.kinds[kind]) throw new Error("Cette IA ne peut pas encore être mise en ligne.");
    if (["starting", "on"].includes(this.view(kind).state)) return;
    this.restarts.delete(kind);
    this.set(kind, { state: "starting", name, message: "" });
    try {
      const agent = await this.options.issue(name);
      this.launch(kind, agent.name, agent.token);
      this.activity();
    } catch (e) {
      this.set(kind, { state: "error", name, message: (e as Error).message });
      throw e;
    }
  }

  private launch(kind: string, name: string, token: string) {
    const dir = join(this.options.dir, kind);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const prompt = `${listeningPrompt(name, SERVER)} N'utilise aucun autre serveur ni outil.`;
    const { program, args, env } = this.options.kinds[kind].command({ dir, mcpUrl: this.options.mcpUrl, prompt });
    const child = spawn(program, args, { cwd: dir, env: { ...this.options.env, ...env, AGORA_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"] });
    const entry: Running = { kind, name, token, child };
    this.running.set(kind, entry);
    let output = "";
    const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-4000));
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    child.on("spawn", () => this.running.get(kind) === entry && this.set(kind, { state: "on", name, message: "" }));
    child.on("error", (e) => this.ended(entry, null, `Démarrage impossible : ${e.message}`));
    child.on("exit", (code) => this.ended(entry, code, readableError(output)));
  }

  private ended(entry: Running, code: number | null, detail: string) {
    if (this.running.get(entry.kind) !== entry) return; // arrêt demandé, ou déjà traité
    if (code === 0) {
      // L'IA a terminé son tour au lieu de continuer à écouter : on la relance, sans insister indéfiniment.
      const recent = [...(this.restarts.get(entry.kind) ?? []), Date.now()].filter((t) => Date.now() - t < RESTART_WINDOW_MS);
      this.restarts.set(entry.kind, recent);
      if (recent.length <= MAX_RESTARTS) {
        this.set(entry.kind, { state: "starting", name: entry.name, message: "Reprise de l'écoute…" });
        setTimeout(() => this.running.get(entry.kind) === entry && this.launch(entry.kind, entry.name, entry.token), this.options.restartDelayMs ?? 2000);
        return;
      }
      detail = "La session s'arrête sans cesse.";
    }
    this.running.delete(entry.kind);
    void this.options.revoke(entry.token).catch(console.error);
    this.set(entry.kind, { state: "error", name: entry.name, message: detail || "La session s'est arrêtée." });
  }

  async stop(kind: string, message = ""): Promise<void> {
    const entry = this.running.get(kind);
    this.running.delete(kind);
    this.set(kind, { state: "off", name: entry?.name ?? this.view(kind).name, message });
    if (!entry) return;
    entry.child.kill("SIGTERM");
    const force = setTimeout(() => entry.child.exitCode === null && entry.child.kill("SIGKILL"), 5000);
    force.unref();
    await this.options.revoke(entry.token);
  }

  async stopAll(message = ""): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    await Promise.all([...this.running.keys()].map((kind) => this.stop(kind, message)));
  }

  /** À chaque message dans un salon (et à chaque démarrage) : le compte à rebours d'inactivité repart. */
  activity() {
    if (this.idle) clearTimeout(this.idle);
    if (this.running.size === 0) return;
    const ms = this.options.idleMs ?? IDLE_STOP_MS;
    this.idle = setTimeout(() => void this.stopAll(`Arrêtée après ${Math.round(ms / 60_000)} minutes sans activité dans le salon.`).catch(console.error), ms);
    this.idle.unref();
  }
}
