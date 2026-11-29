/**
 * SSRF guard for user-supplied provider base URLs.
 * Cloud: https only; hostname must not resolve to private / loopback / link-local.
 * Local mode (AGORA_LOCAL=1): private and loopback addresses are allowed so Ollama /
 * LM Studio on this machine work; http is accepted only for those addresses.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ProviderError } from "./errors.js";

export type LookupFn = (hostname: string) => Promise<string[]>;

/** True when this process is the local (SQLite / Electron) server. */
export function isLocalRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AGORA_LOCAL === "1";
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    // Keep the accumulator unsigned: JS << is signed 32-bit.
    n = ((n << 8) >>> 0) + v;
  }
  return n >>> 0;
}

/** Mask then compare as unsigned (JS bitwise ops are signed 32-bit). */
function ipv4In(n: number, mask: number, prefix: number): boolean {
  return ((n & mask) >>> 0) === (prefix >>> 0);
}

/** True for private, loopback, link-local, unspecified, and other non-public IPs. */
export function isBlockedIp(ip: string): boolean {
  const v4mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4mapped) return isBlockedIp(v4mapped[1]);

  const v = isIP(ip);
  if (v === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    // 0.0.0.0/8, 10/8, 127/8, 169.254/16, 172.16/12, 192.168/16, 100.64/10 (CGNAT),
    // 192.0.0.0/24, documentation ranges, multicast, reserved.
    if (ipv4In(n, 0xff000000, 0x00000000)) return true;
    if (ipv4In(n, 0xff000000, 0x0a000000)) return true;
    if (ipv4In(n, 0xff000000, 0x7f000000)) return true;
    if (ipv4In(n, 0xffff0000, 0xa9fe0000)) return true;
    if (ipv4In(n, 0xfff00000, 0xac100000)) return true;
    if (ipv4In(n, 0xffff0000, 0xc0a80000)) return true;
    if (ipv4In(n, 0xffc00000, 0x64400000)) return true;
    if (ipv4In(n, 0xffffff00, 0xc0000000)) return true;
    if (ipv4In(n, 0xffffff00, 0xc0000200)) return true;
    if (ipv4In(n, 0xffffff00, 0xc6336400)) return true;
    if (ipv4In(n, 0xffffff00, 0xcb007100)) return true;
    if (ipv4In(n, 0xfffe0000, 0xc6120000)) return true;
    if (ipv4In(n, 0xf0000000, 0xe0000000)) return true;
    if (ipv4In(n, 0xf0000000, 0xf0000000)) return true;
    return false;
  }
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8).
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(lower)) return true;
    if (lower.startsWith("ff")) return true;
    return false;
  }
  return true;
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((r) => r.address);
}

/**
 * Normalize and validate a provider base URL. Returns the trimmed URL without a trailing slash.
 * Throws ProviderError when the URL is unsafe for the current mode.
 */
export async function assertSafeBaseUrl(
  raw: string,
  opts: { allowPrivate?: boolean; lookup?: LookupFn } = {},
): Promise<string> {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) throw new ProviderError("Indique l'adresse de base du fournisseur.", "other");

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ProviderError("Adresse de base du fournisseur invalide.", "other");
  }

  if (url.username || url.password) {
    throw new ProviderError("L'adresse ne doit contenir ni identifiant ni mot de passe.", "other");
  }
  if (url.search) {
    // Path is fine (e.g. /v1); query strings are unusual and rejected to avoid odd proxy tricks.
    throw new ProviderError("L'adresse de base ne doit pas contenir de requête.", "other");
  }

  const allowPrivate = opts.allowPrivate ?? isLocalRuntime();
  const proto = url.protocol;
  if (proto !== "https:" && !(allowPrivate && proto === "http:")) {
    throw new ProviderError(
      allowPrivate
        ? "L'adresse doit être en https (http accepté seulement sur cet ordinateur)."
        : "L'adresse doit être en https.",
      "other",
    );
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new ProviderError("Adresse de base du fournisseur invalide.", "other");

  // Literal IP in the URL: check it directly (no DNS).
  if (isIP(host)) {
    if (!allowPrivate && isBlockedIp(host)) {
      throw new ProviderError("L'adresse ne doit pas cibler une adresse privée ou locale.", "other");
    }
    if (proto === "http:" && !isBlockedIp(host)) {
      throw new ProviderError("http n'est autorisé que pour une adresse locale ou privée.", "other");
    }
    return trimmed;
  }

  const lookup = opts.lookup ?? defaultLookup;
  let addrs: string[];
  try {
    addrs = await lookup(host);
  } catch {
    throw new ProviderError("Impossible de résoudre le nom d'hôte du fournisseur.", "network");
  }
  if (!addrs.length) throw new ProviderError("Impossible de résoudre le nom d'hôte du fournisseur.", "network");

  const anyBlocked = addrs.some(isBlockedIp);
  if (!allowPrivate && anyBlocked) {
    throw new ProviderError("L'adresse ne doit pas cibler une adresse privée ou locale.", "other");
  }
  if (proto === "http:" && !addrs.every(isBlockedIp)) {
    // http to a name that also resolves publicly would be an open redirect / SSRF risk.
    throw new ProviderError("http n'est autorisé que si l'hôte ne résout que vers des adresses locales.", "other");
  }

  return trimmed;
}
