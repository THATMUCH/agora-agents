// Tunnel « rapide » de Cloudflare (outil `cloudflared`, installé par l'utilisateur) : une adresse https temporaire qui
// mène à la porte des bots distants, et à elle seule. L'adresse change à chaque ouverture.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

const ADDRESS = /https:\/\/(?!api\.)[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com/;

/** Le chemin d'un programme trouvé dans le PATH ou les emplacements habituels, sinon null. */
export function findProgram(name: string, path: string, extra: string[] = []): string | null {
  for (const dir of [...path.split(delimiter), ...extra]) {
    if (!dir) continue;
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return null;
}

export interface Tunnel {
  url: string;
  close(): void;
}

export function startTunnel(binary: string, port: number, options: { env?: NodeJS.ProcessEnv; timeoutMs?: number; onExit?: () => void } = {}): Promise<Tunnel> {
  return new Promise((done, fail) => {
    const child = spawn(binary, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { env: options.env ?? { HOME: process.env.HOME, PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] });
    let open = false;
    let closed = false;
    let seen = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      fail(new Error("Le tunnel n'a pas donné d'adresse à temps. Vérifie ta connexion Internet."));
    }, options.timeoutMs ?? 30_000);
    const read = (chunk: Buffer) => {
      if (open) return;
      seen = (seen + chunk.toString()).slice(-4000);
      const url = seen.match(ADDRESS)?.[0];
      if (!url) return;
      open = true;
      clearTimeout(timer);
      done({
        url,
        close() {
          closed = true;
          child.kill("SIGTERM");
        },
      });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("error", (e) => {
      clearTimeout(timer);
      fail(new Error(`Tunnel impossible à lancer : ${e.message}`));
    });
    child.on("exit", () => {
      clearTimeout(timer);
      if (!open) fail(new Error("Le tunnel s'est arrêté avant de donner une adresse."));
      else if (!closed) options.onExit?.();
    });
  });
}
