// SHA-256 manifests for desktop release assets.
// The packaged app checks SHA-512 in the channel files. This file is for people downloading by hand.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, writeFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

export const CHECKSUM_FILE = "SHA256SUMS";

const ASSET_NAME = /^[A-Za-z0-9._+-]+$/;

export function assertAssetName(name) {
  if (typeof name !== "string" || name !== basename(name) || !ASSET_NAME.test(name)) throw new Error("asset");
  return name;
}

export function resolveAsset(dir, name) {
  assertAssetName(name);
  const root = resolve(dir);
  const full = resolve(root, name);
  if (relative(root, full) !== name) throw new Error("asset");
  return full;
}

function assertRealFile(file) {
  const info = lstatSync(file);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error("asset");
}

export async function sha256File(file) {
  assertRealFile(file);
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

export function formatSha256Sums(entries) {
  const lines = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of lines) {
    assertAssetName(entry.name);
    if (entry.name === CHECKSUM_FILE) throw new Error("asset");
    if (typeof entry.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw new Error("sha256");
  }
  return lines.map((entry) => `${entry.sha256}  ${entry.name}\n`).join("");
}

export async function writeSha256Sums(dir, names) {
  const entries = [];
  for (const name of names) {
    const full = resolveAsset(dir, name);
    entries.push({ name, sha256: await sha256File(full) });
  }
  const text = formatSha256Sums(entries);
  const dest = resolveAsset(dir, CHECKSUM_FILE);
  try {
    const existing = lstatSync(dest);
    if (existing.isSymbolicLink() || !existing.isFile()) throw new Error("asset");
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  writeFileSync(dest, text, { mode: 0o644 });
  return dest;
}
