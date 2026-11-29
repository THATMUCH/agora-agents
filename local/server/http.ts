// Petits outils HTTP partagés par le salon local et sa porte pour les bots distants.
import type { IncomingMessage, ServerResponse } from "node:http";

/** Raw request bytes. Webhook signatures are computed over these, not over a re-serialized JSON object. */
export async function readRaw(req: IncomingMessage, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw Object.assign(new Error("Requête trop grosse."), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readBody(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw Object.assign(new Error("Requête trop grosse."), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  if (req.headers["content-type"]?.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error("JSON illisible."), { status: 400 });
  }
}

export const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

/** Donne à la requête et à la réponse Node les quelques méthodes que les fonctions utilisent. */
export function adapt(req: IncomingMessage, res: ServerResponse, path: string, body: unknown, extra: object = {}) {
  const request = Object.assign(req, { get: (name: string) => req.headers[name.toLowerCase()] as string | undefined, path, body }, extra);
  const response = Object.assign(res, {
    status(code: number) {
      res.statusCode = code;
      return response;
    },
    set(name: string, value: string) {
      res.setHeader(name, value);
      return response;
    },
    json(value: unknown) {
      if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(value));
      return response;
    },
  });
  return [request, response] as const;
}
