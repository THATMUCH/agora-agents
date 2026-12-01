/**
 * « Connecter une IA » : le pas à pas. L'application fait tout ce qu'elle peut elle-même ; la fenêtre ne reçoit jamais un
 * jeton (la copie passe par ici), et seules des commandes fixes sont lancées.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { slugify } from "../../functions/src/oauthCore.js";
import { listeningPrompt } from "../../src/data/connectGuides.js";
import type { Door } from "../server/door.js";
import type { Ai } from "../server/guide.js";
import type { LocalServer } from "../server/server.js";
import { claudeKind, IDLE_STOP_MS, Sessions } from "../server/sessions.js";
import { findProgram, startTunnel, type Tunnel } from "../server/tunnel.js";

const USUAL = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];

export type CopyTarget = "connector" | "url" | "header" | "prompt";

interface Prepared {
  botId: string;
  name: string;
  connector: string;
  token: string;
  prompt: string;
}

export interface ConnectOptions {
  server: LocalServer;
  dataDir: string;
  /** PATH du terminal (les applications ouvertes depuis le Finder ne l'ont pas). */
  path: () => string;
  copy: (text: string) => void;
  openUrl: (url: string) => void;
  changed: () => void;
}

export class Connect {
  private resolvedPath: string | null = null;
  private sessions: Sessions | null = null;
  private door: Door | null = null;
  private tunnel: Tunnel | null = null;
  private tunnelState: { state: "off" | "starting" | "on"; message: string } = { state: "off", message: "" };
  private prepared: Prepared | null = null;
  private login: ChildProcess | null = null;
  private loginOutput = "";
  private stopListening: () => void;
  /** L'onglet à montrer dans la fenêtre, quand l'orchestrateur l'ouvre pour une IA précise. */
  private focus: { ai: Ai; n: number } | null = null;

  constructor(private options: ConnectOptions) {
    this.stopListening = options.server.onRoomActivity(() => this.sessions?.activity());
  }

  private path() {
    return (this.resolvedPath ??= this.options.path());
  }
  private program(name: string) {
    return findProgram(name, this.path(), USUAL);
  }
  /** Environnement réduit au nécessaire : aucune clé du terminal ne suit dans les sessions. */
  private env(): Record<string, string> {
    const keep = ["HOME", "USER", "LANG", "TMPDIR", "SHELL"];
    return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), PATH: [this.path(), ...USUAL].join(":") };
  }

  /** Muse a son propre profil pour l'application : aucun de tes autres serveurs ni réglages ne l'accompagne. */
  private museProfile() {
    return join(this.options.dataDir, "muse-profile");
  }

  private listening(): Sessions {
    if (this.sessions) return this.sessions;
    const claude = this.program("claude");
    const { server, dataDir } = this.options;
    this.sessions = new Sessions({
      dir: join(dataDir, "listening"),
      mcpUrl: `${server.origin}/mcp`,
      kinds: claude ? { claude: claudeKind(claude) } : {},
      issue: (name) => server.agents.issue(name, "", "session"),
      revoke: (token) => server.agents.revoke(token),
      env: this.env(),
      onChange: () => this.options.changed(),
    });
    return this.sessions;
  }

  async state() {
    const sessions = this.listening();
    return {
      focus: this.focus,
      idleMinutes: Math.round(IDLE_STOP_MS / 60_000),
      claude: { installed: !!this.program("claude"), session: sessions.view("claude") },
      muse: {
        installed: !!this.program("muse"),
        signedIn: existsSync(join(this.museProfile(), "muse", "auth.json")),
        signingIn: !!this.login,
        output: this.loginOutput,
      },
      grok: {
        tool: !!this.program("cloudflared"),
        tunnel: { ...this.tunnelState, url: this.tunnel ? `${this.tunnel.url}/mcp` : "" },
        bots: await this.options.server.agents.remoteBots(),
        prepared: this.prepared && { botId: this.prepared.botId, name: this.prepared.name, connector: this.prepared.connector, prompt: this.prepared.prompt },
      },
    };
  }

  start(kind: string, name: string) {
    if (kind !== "claude") throw new Error("Cette IA ne peut pas encore être mise en ligne depuis l'application.");
    return this.listening().start(kind, String(name).trim() || "Claude");
  }

  // ---- ce que l'orchestrateur peut demander (toujours après la validation d'une carte) ----

  async installed(ai: Ai) {
    return ai === "grok" || !!this.program(ai);
  }

  async startFromGuide(name: string): Promise<"started" | "already"> {
    if (["starting", "on"].includes(this.listening().view("claude").state)) return "already";
    await this.start("claude", name);
    return "started";
  }

  async prepareGrokFromGuide(name: string, role: string) {
    await this.prepareGrok(name, role);
    return { tunnelTool: !!this.program("cloudflared") };
  }

  show(ai: Ai) {
    this.focus = { ai, n: (this.focus?.n ?? 0) + 1 };
    this.options.changed();
  }

  stop(kind: string) {
    return this.listening().stop(String(kind));
  }

  /** `muse login` : un code à approuver dans le navigateur, par toi. */
  museLogin() {
    const muse = this.program("muse");
    if (!muse) throw new Error("Muse Code n'est pas installé.");
    if (this.login) return;
    mkdirSync(this.museProfile(), { recursive: true, mode: 0o700 });
    this.loginOutput = "";
    const child = spawn(muse, ["login"], { env: { ...this.env(), XDG_CONFIG_HOME: this.museProfile() }, stdio: ["ignore", "pipe", "pipe"] });
    this.login = child;
    const timer = setTimeout(() => child.kill("SIGTERM"), 5 * 60_000);
    const read = (chunk: Buffer) => {
      // Couleurs du terminal retirées pour l'affichage.
      this.loginOutput = (this.loginOutput + chunk.toString().replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")).slice(-1500);
      this.options.changed();
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const end = () => {
      clearTimeout(timer);
      if (this.login === child) this.login = null;
      this.options.changed();
    };
    child.on("exit", end);
    child.on("error", (e) => {
      this.loginOutput = `Connexion impossible : ${e.message}`;
      end();
    });
    this.options.changed();
  }

  /** Ouvre dans le navigateur l'adresse https affichée par `muse login`. */
  museOpenLogin() {
    const url = this.loginOutput.match(/https:\/\/[^\s"'<>]+/)?.[0];
    if (url) this.options.openUrl(url);
  }

  async setTunnel(on: boolean) {
    if (!on) return this.closeTunnel("");
    if (this.tunnelState.state !== "off") return;
    const binary = this.program("cloudflared");
    if (!binary) throw new Error("L'outil de tunnel « cloudflared » n'est pas installé.");
    this.tunnelState = { state: "starting", message: "" };
    this.options.changed();
    try {
      this.door = await this.options.server.openDoor();
      this.tunnel = await startTunnel(binary, this.door.port, { env: this.env(), onExit: () => void this.closeTunnel("Le tunnel s'est arrêté.") });
      this.tunnelState = { state: "on", message: "" };
    } catch (e) {
      await this.closeTunnel((e as Error).message);
      throw e;
    }
    this.options.changed();
  }

  private async closeTunnel(message: string) {
    this.tunnel?.close();
    this.tunnel = null;
    const door = this.door;
    this.door = null;
    await door?.close();
    this.tunnelState = { state: "off", message };
    this.options.changed();
  }

  /** Un bot Grok : son identité, son jeton (nouveau à chaque préparation) et sa consigne. */
  async prepareGrok(name: string, role: string) {
    const agent = await this.options.server.agents.issue(String(name), String(role) || "Grok", "distant");
    const connector = `room-${slugify(agent.name)}`;
    const prompt = `${listeningPrompt(agent.name, connector)} Utilise uniquement le connecteur ${connector} : n'utilise jamais le connecteur d'un autre bot.`;
    this.prepared = { botId: agent.botId, name: agent.name, token: agent.token, connector, prompt };
    this.options.changed();
  }

  copy(target: CopyTarget) {
    const p = this.prepared;
    const values: Record<CopyTarget, string | undefined> = {
      connector: p?.connector,
      url: this.tunnel ? `${this.tunnel.url}/mcp` : undefined,
      header: p ? `Bearer ${p.token}` : undefined,
      prompt: p?.prompt,
    };
    const value = values[target];
    if (!value) throw new Error("Rien à copier pour le moment.");
    this.options.copy(value);
  }

  /** À la fermeture : plus d'écoute, plus de porte ouverte. */
  async close() {
    this.stopListening();
    this.login?.kill("SIGTERM");
    await this.sessions?.stopAll();
    await this.closeTunnel("");
  }
}
