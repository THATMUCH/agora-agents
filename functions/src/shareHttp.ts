/**
 * Owner callables for room share links / export, and the public read-only GET.
 */
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { requireUser } from "./oauthHttp.js";
import { renderShareHtml } from "./shareExport.js";
import { allowShareRead } from "./shareRateLimit.js";
import {
  disableRoomShareFor,
  enableRoomShareFor,
  exportRoomShareFor,
  getRoomShareStatusFor,
  resolveShareToken,
  rotateRoomShareFor,
} from "./shareStore.js";
import { isShareToken } from "./shareTokens.js";

const callableOpts = { region: "europe-west1", invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 60 };

const str = (value: unknown) => (typeof value === "string" ? value : "");

type ShareReq = {
  method?: string;
  path?: string;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
};
type ShareRes = {
  status(code: number): ShareRes;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

function clientIp(req: ShareReq): string {
  const forwarded = req.headers?.["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === "string" && raw.trim()) return raw.split(",")[0]!.trim().slice(0, 64);
  if (typeof req.ip === "string" && req.ip) return req.ip.slice(0, 64);
  return "unknown";
}

function tokenFromPath(path: string): string {
  const parts = path.split("?")[0]!.split("/").filter(Boolean);
  // /share/:token
  const i = parts.indexOf("share");
  if (i < 0 || i + 1 >= parts.length) return "";
  return parts[i + 1] ?? "";
}

const EMPTY_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Not found</title></head><body><p>Not found.</p></body></html>`;

function emptyShareResponse(res: ShareRes): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; script-src 'none'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  res.status(404).end(EMPTY_HTML);
}

/** Turn sharing on for a room. Returns the plaintext token once. */
export const enableRoomShareCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const roomId = str(data.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  const scope = data.scope === "fromNow" ? "fromNow" : "whole";
  return enableRoomShareFor(
    uid,
    {
      roomId,
      scope,
      includeNote: data.includeNote === true,
      includeMemory: data.includeMemory === true,
    },
    Date.now(),
  );
});

/** Turn sharing off. The previous link stops working immediately. */
export const disableRoomShareCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  return disableRoomShareFor(uid, roomId, Date.now());
});

/** Replace the token. The old link stops working immediately. */
export const rotateRoomShareCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  return rotateRoomShareFor(uid, roomId, Date.now());
});

/** Owner status without the token. */
export const getRoomShareStatusCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const roomId = str((request.data as { roomId?: unknown } | undefined)?.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  return getRoomShareStatusFor(uid, roomId);
});

/**
 * Static export (HTML or Markdown). Works in local mode where there is no public URL.
 * Uses the same projection as the live share page.
 */
export const exportRoomShareCall = onCall(callableOpts, async (request) => {
  const uid = requireUser(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const roomId = str(data.roomId);
  if (!roomId) throw new HttpsError("invalid-argument", "Unknown room.");
  const format = data.format === "markdown" ? "markdown" : "html";
  const scope = data.scope === "fromNow" ? "fromNow" : "whole";
  return exportRoomShareFor(
    uid,
    {
      roomId,
      format,
      scope,
      includeNote: data.includeNote === true,
      includeMemory: data.includeMemory === true,
    },
    Date.now(),
  );
});

/**
 * Public read-only share page. Same empty 404 for unknown, revoked, rotated,
 * disabled, archived, and deleted rooms. Rate limited. noindex. No third-party content.
 */
export const roomShare = onRequest(
  { region: "europe-west1", invoker: "public", cors: false, maxInstances: 10, timeoutSeconds: 30 },
  async (req, res) => {
    const request = req as ShareReq;
    const response = res as unknown as ShareRes;

    if (request.method !== "GET" && request.method !== "HEAD") {
      emptyShareResponse(response);
      return;
    }

    if (!allowShareRead(clientIp(request))) {
      emptyShareResponse(response);
      return;
    }

    const token = tokenFromPath(String(request.path ?? ""));
    if (!isShareToken(token)) {
      emptyShareResponse(response);
      return;
    }

    const view = await resolveShareToken(token, Date.now());
    if (!view) {
      emptyShareResponse(response);
      return;
    }

    const html = renderShareHtml(view);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; script-src 'none'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    if (request.method === "HEAD") {
      response.status(200).end();
      return;
    }
    response.status(200).end(html);
  },
);
