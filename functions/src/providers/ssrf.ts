/**
 * SSRF guard for user-supplied provider base URLs.
 * Cloud: https only; hostname must not resolve to private / loopback / link-local /
 * documentation / NAT64-to-private / 6to4-to-private addresses.
 * Local mode (AGORA_LOCAL=1): private and loopback addresses are allowed so Ollama /
 * LM Studio on this machine work; http is accepted only for those addresses.
 * AGORA_LOCAL is refused when Cloud Functions env (K_SERVICE / FUNCTION_TARGET) is set.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ProviderError } from "./errors.js";

export type LookupFn = (hostname: string) => Promise<string[]>;

/** Refuse AGORA_LOCAL inside a Cloud Functions / Cloud Run process. */
export function assertAgoraLocalNotInCloud(env: NodeJS.ProcessEnv = process.env): void {
  if (env.AGORA_LOCAL === "1" && (env.K_SERVICE || env.FUNCTION_TARGET)) {
    throw new Error("AGORA_LOCAL must not be set in the Cloud Functions runtime.");
  }
}

/** True when this process is the local (SQLite / Electron) server. */
export function isLocalRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  assertAgoraLocalNotInCloud(env);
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
    n = ((n << 8) >>> 0) + v;
  }
  return n >>> 0;
}

function ipv4In(n: number, mask: number, prefix: number): boolean {
  return ((n & mask) >>> 0) === (prefix >>> 0);
}

/** True for private, loopback, link-local, unspecified, and other non-public IPv4. */
export function isBlockedIpv4Int(n: number): boolean {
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

/**
 * Expand an IPv6 textual address into 16 bytes.
 * Accepts forms Node's URL parser emits (e.g. ::ffff:7f00:1).
 */
export function parseIpv6Bytes(ip: string): Uint8Array | null {
  const raw = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (!raw || raw.includes(".")) {
    // Dotted quad should already have been rewritten by URL; reject leftovers.
    if (raw.includes(".")) {
      const m = raw.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
      if (!m) return null;
      const v4 = ipv4ToInt(m[2]);
      if (v4 === null) return null;
      const head = m[1];
      const hexTail = ((v4 >>> 16) & 0xffff).toString(16) + ":" + (v4 & 0xffff).toString(16);
      return parseIpv6Bytes(head + hexTail);
    }
  }
  if ((raw.match(/::/g) || []).length > 1) return null;
  let head: string[];
  let tail: string[];
  if (raw.includes("::")) {
    const [h, t] = raw.split("::");
    head = h ? h.split(":") : [];
    tail = t ? t.split(":") : [];
  } else {
    head = raw.split(":");
    tail = [];
  }
  if (head.some((p) => p.length > 4) || tail.some((p) => p.length > 4)) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  if (!raw.includes("::") && head.length !== 8) return null;
  const parts = [...head, ...Array(missing).fill("0"), ...tail];
  if (parts.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{0,4}$/.test(parts[i])) return null;
    const v = parseInt(parts[i] || "0", 16);
    if (!Number.isFinite(v) || v > 0xffff) return null;
    out[i * 2] = (v >>> 8) & 0xff;
    out[i * 2 + 1] = v & 0xff;
  }
  return out;
}

function u16(bytes: Uint8Array, i: number): number {
  return ((bytes[i] << 8) | bytes[i + 1]) >>> 0;
}

function prefixMatch(bytes: Uint8Array, prefix: number[], prefixBits: number): boolean {
  const full = Math.floor(prefixBits / 8);
  for (let i = 0; i < full; i++) {
    if (bytes[i] !== (prefix[i] ?? 0)) return false;
  }
  const rem = prefixBits % 8;
  if (rem === 0) return true;
  const mask = (0xff << (8 - rem)) & 0xff;
  return (bytes[full] & mask) === ((prefix[full] ?? 0) & mask);
}

function bytesToIpv4Int(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
}

/** Embedded IPv4 for mapped / compatible / NAT64 / 6to4 prefixes, or null. */
export function embeddedIpv4(bytes: Uint8Array): number | null {
  // ::ffff:0:0/96 (IPv4-mapped)
  if (prefixMatch(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96)) {
    return bytesToIpv4Int(bytes, 12);
  }
  // ::/96 (IPv4-compatible, deprecated) — excludes :: and ::1 handled elsewhere
  if (prefixMatch(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 96)) {
    const v4 = bytesToIpv4Int(bytes, 12);
    if (v4 === 0 || v4 === 1) return null; // :: and ::1
    return v4;
  }
  // 64:ff9b::/96 (NAT64 well-known)
  if (u16(bytes, 0) === 0x64 && u16(bytes, 2) === 0xff9b && u16(bytes, 4) === 0 && u16(bytes, 6) === 0 && u16(bytes, 8) === 0 && u16(bytes, 10) === 0) {
    return bytesToIpv4Int(bytes, 12);
  }
  // 64:ff9b:1::/48 (NAT64)
  if (u16(bytes, 0) === 0x64 && u16(bytes, 2) === 0xff9b && u16(bytes, 4) === 1) {
    return bytesToIpv4Int(bytes, 12);
  }
  // 2002::/16 (6to4) — IPv4 in bits 16–48
  if (u16(bytes, 0) === 0x2002) {
    return bytesToIpv4Int(bytes, 2);
  }
  return null;
}

function isBlockedIpv6Bytes(bytes: Uint8Array): boolean {
  const embedded = embeddedIpv4(bytes);
  if (embedded !== null) return isBlockedIpv4Int(embedded);

  // ::/128 unspecified, ::1 loopback
  const allZero = bytes.every((b) => b === 0);
  if (allZero) return true;
  if (allZero === false && bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1) return true;

  // fc00::/7 ULA
  if ((bytes[0] & 0xfe) === 0xfc) return true;
  // fe80::/10 link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  // fec0::/10 site-local (deprecated)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true;
  // ff00::/8 multicast
  if (bytes[0] === 0xff) return true;
  // 100::/64 discard-only
  if (u16(bytes, 0) === 0x0100 && u16(bytes, 2) === 0 && u16(bytes, 4) === 0 && u16(bytes, 6) === 0) return true;
  // 2001:db8::/32 documentation
  if (u16(bytes, 0) === 0x2001 && u16(bytes, 2) === 0x0db8) return true;
  // 2001::/32 Teredo
  if (u16(bytes, 0) === 0x2001 && u16(bytes, 2) === 0) return true;

  // Allow only global unicast 2000::/3
  if ((bytes[0] & 0xe0) !== 0x20) return true;
  return false;
}

/** True for private, loopback, link-local, unspecified, and other non-public IPs. */
export function isBlockedIp(ip: string): boolean {
  const host = ip.replace(/^\[|\]$/g, "");
  const v = isIP(host);
  if (v === 4) {
    const n = ipv4ToInt(host);
    if (n === null) return true;
    return isBlockedIpv4Int(n);
  }
  if (v === 6) {
    const bytes = parseIpv6Bytes(host);
    if (!bytes) return true;
    return isBlockedIpv6Bytes(bytes);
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
    throw new ProviderError("http n'est autorisé que si l'hôte ne résout que vers des adresses locales.", "other");
  }

  return trimmed;
}
