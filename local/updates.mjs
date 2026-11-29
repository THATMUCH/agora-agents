// Update checks for the packaged desktop app.
// electron-updater can read the channel files this module writes, but it cannot install the
// archives local/package.mjs produces: macOS wants a signed Squirrel.Mac zip, Windows an NSIS
// .exe, and Linux an AppImage. Windows and Linux therefore swap the unpacked folder after a
// SHA-512 check and a confirmation. Unsigned macOS only opens the release page.
import { createHash, timingSafeEqual } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, cpSync, createReadStream, createWriteStream, lstatSync, mkdtempSync, openSync, readdirSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { archiveFileName } from "./package-options.mjs";

export const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
export const INITIAL_CHECK_DELAY_MS = 15_000;
export const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_REDIRECTS = 5;
const OWNER = "THATMUCH";
const REPO = "agora-agents";
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const ARCHIVE_NAME = /^Agora-Agents-(darwin|win32|linux)-(x64|arm64)\.(zip|tar\.gz)$/;
const RELEASE_PATH = /^\/thatmuch\/agora-agents\/releases\/(?:latest\/download\/[A-Za-z0-9._+-]+|download\/(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\/[A-Za-z0-9._+-]+)$/i;
const DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);
const REQUEST_HEADERS = { "User-Agent": "Agora-Agents", Accept: "*/*" };

export function shouldAutoCheck({ packaged, defaultApp, enabled }) {
  return canCheck({ packaged, defaultApp }) && enabled === true;
}

export function canCheck({ packaged, defaultApp }) {
  return packaged === true && defaultApp !== true;
}

export function parseUpdatePreference(text) {
  if (typeof text !== "string" || text.trim() === "") return { enabled: true };
  try {
    const data = JSON.parse(text);
    if (!data || typeof data.enabled !== "boolean") return { enabled: true };
    return { enabled: data.enabled };
  } catch {
    return { enabled: true };
  }
}

export function serializeUpdatePreference(enabled) {
  if (typeof enabled !== "boolean") throw new Error("enabled");
  return `${JSON.stringify({ enabled })}\n`;
}

export function parseSemver(value) {
  if (typeof value !== "string") return null;
  const match = SEMVER.exec(value);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split(".") : null,
  };
}

function compareSemver(a, b) {
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const length = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < length; i += 1) {
    const left = a.pre[i];
    const right = b.pre[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const leftNumber = /^[0-9]+$/.test(left);
    const rightNumber = /^[0-9]+$/.test(right);
    if (leftNumber && rightNumber) {
      const diff = Number(left) - Number(right);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (leftNumber !== rightNumber) {
      return leftNumber ? -1 : 1;
    } else if (left !== right) {
      return left > right ? 1 : -1;
    }
  }
  return 0;
}

/** A prerelease is not offered to a stable install. A `v` prefix is not a version. */
export function isNewer(current, available) {
  const left = parseSemver(current);
  const right = parseSemver(available);
  if (!left || !right) return false;
  if (right.pre && !left.pre) return false;
  return compareSemver(right, left) > 0;
}

export function tagMatchesVersion(tag, version) {
  return tag === `v${version}` && parseSemver(version) !== null;
}

export function validateReleaseTag(env, version) {
  const ref = env.GITHUB_REF || "";
  if (!ref.startsWith("refs/tags/")) return;
  const tag = ref.slice("refs/tags/".length);
  if (!tagMatchesVersion(tag, version)) throw new Error(`tag ${tag} does not match package version ${version}`);
}

export function feedFileName(platform, arch) {
  if (platform === "darwin") return "latest-mac.yml";
  if (platform === "win32") return "latest.yml";
  if (platform === "linux" && arch === "x64") return "latest-linux.yml";
  if (platform === "linux" && arch) return `latest-linux-${arch}.yml`;
  return null;
}

// GitHub's /releases/latest feed is the newest release that is not a prerelease.
// The rolling nightly tag is a prerelease, so a packaged app does not follow it.
export function stableUpdateFeedUrl(platform, arch) {
  const file = feedFileName(platform, arch);
  if (!file) return null;
  return `https://github.com/${OWNER}/${REPO}/releases/latest/download/${file}`;
}

export function packagedExecutableName(platform) {
  if (platform === "win32") return "Agora Agents.exe";
  if (platform === "linux") return "Agora Agents";
  return null;
}

export function installDirectory(execPath, platform) {
  const expected = packagedExecutableName(platform);
  if (!expected || basename(execPath) !== expected) return null;
  const dir = dirname(execPath);
  try {
    assertSafeDir(dir);
  } catch {
    return null;
  }
  return dir;
}

export function updateDelivery({ platform, arch, fileName }) {
  if (fileName !== archiveFileName(platform, arch)) return { mode: "link", reason: "asset-mismatch" };
  if (platform === "darwin") return { mode: "link", reason: "unsigned-macos" };
  if (platform === "win32" || platform === "linux") return { mode: "install" };
  return { mode: "link", reason: "unsupported" };
}

export function describeUpdate({ current, next, reason }) {
  const message = `La version ${next} est disponible (tu as ${current}).`;
  if (reason === "install") {
    return {
      message,
      detail: "Tu choisis d'installer. L'application ne redémarre que si tu le demandes.",
      confirm: "Installer",
      dismiss: "Plus tard",
    };
  }
  if (reason === "unsigned-macos") {
    return {
      message,
      detail: "Cette application n'est pas signée : macOS ne peut pas installer la mise à jour tout seul. La page de la version reste disponible.",
      confirm: "Voir la version",
      dismiss: "Plus tard",
    };
  }
  return {
    message,
    detail: "La mise à jour ne peut pas s'installer dans ce dossier. La page de la version reste disponible.",
    confirm: "Voir la version",
    dismiss: "Plus tard",
  };
}

export function restartPrompt(version) {
  return {
    message: `La version ${version} est téléchargée et son empreinte correspond.`,
    detail: "Redémarrer maintenant pour l'installer ? Rien ne change si tu choisis plus tard.",
    confirm: "Redémarrer",
    dismiss: "Plus tard",
  };
}

export function integrityPrompt() {
  return {
    message: "Le fichier téléchargé ne correspond pas à l'empreinte publiée. Rien n'a été installé.",
    confirm: "Voir la version",
    dismiss: "Fermer",
  };
}

export function installFailedPrompt() {
  return {
    message: "La mise à jour n'a pas pu être installée. Rien n'a été remplacé.",
    detail: "Tu peux la télécharger sur la page de la version.",
    confirm: "Voir la version",
    dismiss: "Fermer",
  };
}

export function devPrompt() {
  return { message: "Les mises à jour ne sont pas vérifiées quand l'application est lancée depuis le code source." };
}

export function currentPrompt(version) {
  return { message: `Tu as déjà la dernière version (${version}).` };
}

export function offlinePrompt() {
  return { message: "Impossible de vérifier les mises à jour pour le moment." };
}

export function releasePageUrl(tag) {
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) return null;
  return `https://github.com/${OWNER}/${REPO}/releases/tag/${tag}`;
}

export function isReleasePage(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) return false;
  return new RegExp(`^/${OWNER}/${REPO}/releases(?:/tag/v\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)?$`, "i").test(url.pathname);
}

function scalar(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isArchiveFileName(name) {
  return typeof name === "string" && ARCHIVE_NAME.test(name);
}

function decodeSha512(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 64) return null;
  const canonical = decoded.toString("base64").replace(/=+$/, "");
  if (canonical !== value.replace(/=+$/, "")) return null;
  return decoded;
}

export function sha512Equal(actual, expected) {
  const left = decodeSha512(actual);
  const right = decodeSha512(expected);
  if (!left || !right) return false;
  return timingSafeEqual(left, right);
}

export function serializeLatestYml({ version, fileName, sha512, size, releaseDate }) {
  if (!parseSemver(version)) throw new Error("version");
  if (!isArchiveFileName(fileName)) throw new Error("file");
  if (!decodeSha512(sha512)) throw new Error("sha512");
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE_BYTES) throw new Error("size");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(releaseDate)) throw new Error("date");
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${fileName}`,
    `    sha512: '${sha512}'`,
    `    size: ${size}`,
    `path: ${fileName}`,
    `sha512: '${sha512}'`,
    `releaseDate: '${releaseDate}'`,
    "",
  ].join("\n");
}

export function parseLatestYml(text) {
  if (typeof text !== "string" || text.length > MAX_METADATA_BYTES || /[&*]/.test(text)) throw new Error("metadata");
  const top = {};
  const files = [];
  let current = null;
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = line.match(/^ {2}- url:\s*(.*)$/);
    if (item) {
      current = { url: scalar(item[1]) };
      files.push(current);
      continue;
    }
    const nested = line.match(/^ {4}(sha512|size):\s*(.*)$/);
    if (nested) {
      if (!current) throw new Error("metadata");
      current[nested[1]] = scalar(nested[2]);
      continue;
    }
    if (line === "files:") {
      current = null;
      continue;
    }
    const head = line.match(/^(version|path|sha512|releaseDate):\s*(.*)$/);
    if (head) {
      current = null;
      top[head[1]] = scalar(head[2]);
      continue;
    }
    throw new Error("metadata");
  }
  if (!parseSemver(top.version) || !isArchiveFileName(top.path)) throw new Error("metadata");
  const listed = files.find((file) => file.url === top.path);
  if (!listed || (listed.sha512 && top.sha512 && listed.sha512 !== top.sha512)) throw new Error("metadata");
  const sha512 = listed.sha512 || top.sha512;
  if (!decodeSha512(sha512)) throw new Error("metadata");
  const size = Number(listed.size);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE_BYTES) throw new Error("metadata");
  return { version: top.version, fileName: top.path, sha512, size, releaseDate: top.releaseDate || null };
}

export async function sha512File(file) {
  const hash = createHash("sha512");
  await pipeline(createReadStream(file), hash);
  return hash.digest("base64");
}

function assetUrl(tag, fileName) {
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag) || !isArchiveFileName(fileName)) return null;
  return `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${fileName}`;
}

export function tagFromDownloadUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return null;
  const match = url.pathname.match(/^\/thatmuch\/agora-agents\/releases\/download\/(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\/[A-Za-z0-9._+-]+$/i);
  return match ? match[1] : null;
}

export function isAllowedUpdateUrl(value, { redirect = false } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!DOWNLOAD_HOSTS.has(host)) return false;
  if (host === "github.com") return RELEASE_PATH.test(url.pathname);
  return redirect === true;
}

export async function fetchRelease(url, { fetch, maxRedirects = MAX_REDIRECTS } = {}) {
  if (typeof fetch !== "function" || !isAllowedUpdateUrl(url)) throw new Error("url");
  let current = url;
  let tag = tagFromDownloadUrl(current);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(current, { redirect: "manual", headers: REQUEST_HEADERS });
    const found = tagFromDownloadUrl(current);
    if (found) tag = found;
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("redirect");
      const next = new URL(location, current).href;
      if (!isAllowedUpdateUrl(next, { redirect: true })) throw new Error("redirect");
      current = next;
      continue;
    }
    return { response, tag, url: current };
  }
  throw new Error("redirect");
}

async function readText(response) {
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_METADATA_BYTES) throw new Error("metadata");
  return buffer.toString("utf8");
}

export async function inspectUpdate({ platform, arch, currentVersion, fetch }) {
  const url = stableUpdateFeedUrl(platform, arch);
  if (!url) return { state: "unavailable" };
  const { response, tag } = await fetchRelease(url, { fetch });
  if (response.status !== 200) return { state: "unavailable" };
  const meta = parseLatestYml(await readText(response));
  if (!tag || !tagMatchesVersion(tag, meta.version)) throw new Error("tag");
  if (!isNewer(currentVersion, meta.version)) return { state: "current" };
  return {
    state: "available",
    version: meta.version,
    tag,
    fileName: meta.fileName,
    sha512: meta.sha512,
    size: meta.size,
    pageUrl: releasePageUrl(tag),
    delivery: updateDelivery({ platform, arch, fileName: meta.fileName }),
  };
}

async function writeBody(response, dest, { maxBytes, expectedSize, onProgress }) {
  const declared = Number(response.headers.get("content-length"));
  if (response.headers.get("content-length") && declared !== expectedSize) throw new Error("size");
  const hash = createHash("sha512");
  let received = 0;
  const source = response.body
    ? Readable.fromWeb(response.body)
    : Readable.from(Buffer.from(await response.arrayBuffer()));
  const hasher = new Transform({
    transform(chunk, _encoding, callback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      received += buf.length;
      if (received > maxBytes) {
        callback(new Error("size"));
        return;
      }
      hash.update(buf);
      onProgress?.({ received, total: expectedSize });
      callback(null, buf);
    },
  });
  await pipeline(source, hasher, createWriteStream(dest));
  return { size: received, sha512: hash.digest("base64") };
}

export async function downloadReleaseFile({ tag, fileName, sha512, size, dest, fetch, onProgress }) {
  if (!isArchiveFileName(fileName) || !decodeSha512(sha512)) throw new Error("integrity");
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE_BYTES) throw new Error("size");
  const url = assetUrl(tag, fileName);
  if (!url) throw new Error("url");
  const partial = `${dest}.partial`;
  try {
    const { response } = await fetchRelease(url, { fetch });
    if (response.status !== 200) throw new Error("download");
    const received = await writeBody(response, partial, { maxBytes: MAX_ARCHIVE_BYTES, expectedSize: size, onProgress });
    if (received.size !== size || !sha512Equal(received.sha512, sha512)) throw new Error("integrity");
    renameSync(partial, dest);
    return received;
  } catch (error) {
    rmSync(partial, { force: true });
    if (error instanceof Error && error.message === "integrity") rmSync(dest, { force: true });
    throw error;
  }
}

export function assertSafeArchiveEntries(entries) {
  const tops = new Set();
  for (const raw of entries) {
    const name = String(raw).replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
    if (!name) continue;
    if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) throw new Error("archive");
    const parts = name.split("/");
    if (parts.some((part) => part === "" || part === "." || part === "..")) throw new Error("archive");
    tops.add(parts[0]);
  }
  if (tops.size !== 1) throw new Error("archive");
  return [...tops][0];
}

export function assertExtractedTree(root) {
  const realRoot = realpathSync(root);
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error("archive");
      if (!entry.isDirectory() && !entry.isFile()) throw new Error("archive");
      const real = realpathSync(full);
      const fromRoot = relative(realRoot, real);
      if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) throw new Error("archive");
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
}

export function locateStagedApp(root, executableName) {
  assertSafeExe(executableName);
  assertExtractedTree(root);
  const entries = readdirSync(root, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
  if (entries.length !== 1 || dirs.length !== 1) throw new Error("archive");
  const staged = join(root, dirs[0].name);
  const executable = join(staged, executableName);
  if (!lstatSync(executable).isFile()) throw new Error("executable");
  return staged;
}

export function stageDirectoryName(installDir) {
  return `${installDir}.agora-next`;
}

export function backupDirectoryName(installDir) {
  return `${installDir}.agora-previous`;
}

function assertSafeDir(dir) {
  if (typeof dir !== "string" || !isAbsolute(dir) || /[\0\r\n]/.test(dir) || dir === parse(dir).root) throw new Error("path");
}

const WORKSPACE_PREFIX = "agora-update-";

/** A mode-0700 directory with an unpredictable name. Callers put the download, the plan, and the helper inside it. */
export function createUpdateWorkspace(parent) {
  assertSafeDir(parent);
  const parentInfo = lstatSync(parent);
  if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory()) throw new Error("symlink");
  const directory = mkdtempSync(join(parent, WORKSPACE_PREFIX));
  chmodSync(directory, 0o700);
  const info = lstatSync(directory);
  if (info.isSymbolicLink() || !info.isDirectory() || dirname(directory) !== parent) throw new Error("symlink");
  return directory;
}

/** Create a new file. A path that already exists, including a symlink, is refused and not followed. */
export function writeExclusiveFile(file, contents, mode) {
  if (typeof file !== "string" || !isAbsolute(file) || /[\0\r\n]/.test(file)) throw new Error("path");
  let existing = null;
  try {
    existing = lstatSync(file);
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  if (existing) throw new Error(existing.isSymbolicLink() ? "symlink" : "EEXIST");
  const fd = openSync(file, "wx", mode);
  try {
    writeSync(fd, contents);
  } finally {
    closeSync(fd);
  }
}

/** Delete a real directory. A symlink is refused, so the target is left untouched. */
export function removeRealDirectory(directory) {
  assertSafeDir(directory);
  const info = lstatSync(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("symlink");
  rmSync(directory, { recursive: true });
}

/** Delete a workspace this module created. A symlink is refused, so the target is left untouched. */
export function removeUpdateWorkspace(directory) {
  const name = basename(directory);
  if (!name.startsWith(WORKSPACE_PREFIX) || name.length <= WORKSPACE_PREFIX.length) throw new Error("path");
  removeRealDirectory(directory);
}

export function workspaceChild(directory, name) {
  if (typeof name !== "string" || name === "" || name === "." || name === ".." || /[/\\\0\r\n]/.test(name)) throw new Error("path");
  const directoryInfo = lstatSync(directory);
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new Error("symlink");
  return join(directory, name);
}

function assertSafeExe(name) {
  if (typeof name !== "string" || name === "" || name === "." || name === ".." || /[/\\\0\r\n]/.test(name)) {
    throw new Error("executable");
  }
}

export function placeStagedApp({ extractedRoot, installDir, executableName }) {
  assertSafeDir(installDir);
  const stagedApp = locateStagedApp(extractedRoot, executableName);
  const stagedDir = stageDirectoryName(installDir);
  const backupDir = backupDirectoryName(installDir);
  for (const dir of [stagedDir, backupDir]) {
    try {
      if (lstatSync(dir).isSymbolicLink()) throw new Error("symlink");
    } catch (error) {
      if (error && error.code !== "ENOENT") throw error;
    }
  }
  rmSync(stagedDir, { recursive: true, force: true });
  try {
    renameSync(stagedApp, stagedDir);
  } catch (error) {
    if (!error || error.code !== "EXDEV") throw error;
    cpSync(stagedApp, stagedDir, { recursive: true, verbatimSymlinks: true });
    rmSync(stagedApp, { recursive: true, force: true });
  }
  return { stagedDir, backupDir };
}

export function planFileContents({ pid, installDir, stagedDir, backupDir, executableName }) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error("pid");
  for (const dir of [installDir, stagedDir, backupDir]) assertSafeDir(dir);
  if (new Set([installDir, stagedDir, backupDir]).size !== 3) throw new Error("paths overlap");
  assertSafeExe(executableName);
  return `${pid}\n${installDir}\n${stagedDir}\n${backupDir}\n${executableName}\n`;
}

export function extractArchive({ archive, destDir, platform, execFile = spawnSync }) {
  const tarOptions = { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 };
  const list = execFile("tar", [platform === "linux" ? "-tzf" : "-tf", archive], tarOptions);
  if (list.status !== 0) throw new Error("archive");
  assertSafeArchiveEntries(String(list.stdout).split(/\r?\n/));
  const extracted = execFile("tar", [platform === "linux" ? "-xzf" : "-xf", archive, "-C", destDir], tarOptions);
  if (extracted.status !== 0) throw new Error("archive");
  assertExtractedTree(destDir);
}

export const APPLY_UPDATE_SH = `#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then
  echo "usage: apply-update.sh plan" >&2
  exit 2
fi
plan=$1
pid=$(sed -n '1p' "$plan")
install=$(sed -n '2p' "$plan")
staged=$(sed -n '3p' "$plan")
backup=$(sed -n '4p' "$plan")
exe=$(sed -n '5p' "$plan")
case $pid in
  ''|*[!0-9]*) exit 2 ;;
esac
case $exe in
  ''|*'/'*) exit 2 ;;
esac
if [ -L "$install" ] || [ -L "$staged" ] || [ -L "$backup" ]; then
  exit 2
fi
if [ ! -d "$install" ] || [ ! -d "$staged" ] || [ ! -f "$staged/$exe" ]; then
  exit 2
fi
while kill -0 "$pid" 2>/dev/null; do
  sleep 0.2
done
sleep 0.5
if [ -e "$backup" ]; then
  if [ -L "$backup" ] || [ ! -d "$backup" ]; then
    exit 2
  fi
  rm -rf "$backup"
fi
if ! mv "$install" "$backup"; then
  exit 1
fi
if ! mv "$staged" "$install"; then
  mv "$backup" "$install" || exit 1
  nohup "$install/$exe" >/dev/null 2>&1 &
  exit 1
fi
chmod +x "$install/$exe" 2>/dev/null || true
nohup "$install/$exe" >/dev/null 2>&1 &
# Drop only the private directory that holds this plan. Anything else is left alone.
case "$plan" in
  *..*) exit 0 ;;
esac
work=$(dirname "$plan")
case "$(basename "$work")" in
  agora-update-*) ;;
  *) exit 0 ;;
esac
if [ -L "$work" ] || [ ! -d "$work" ]; then
  exit 0
fi
rm -rf "$work" || true
`;

export const APPLY_UPDATE_PS1 = `$ErrorActionPreference = 'Stop'
if ($args.Count -ne 1) { exit 2 }
$plan = @(Get-Content -LiteralPath $args[0])
if ($plan.Count -lt 5) { exit 2 }
$procId = [string]$plan[0]
$install = [string]$plan[1]
$staged = [string]$plan[2]
$backup = [string]$plan[3]
$exe = [string]$plan[4]
if ($procId -notmatch '^[0-9]+$') { exit 2 }
if ([string]::IsNullOrEmpty($exe) -or $exe.Contains([char]47) -or $exe.Contains([char]92)) { exit 2 }
function Test-Reparse([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $false }
  $item = Get-Item -LiteralPath $path -Force
  return [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
}
if ((Test-Reparse $install) -or (Test-Reparse $staged) -or (Test-Reparse $backup)) { exit 2 }
if (-not (Test-Path -LiteralPath $install -PathType Container)) { exit 2 }
if (-not (Test-Path -LiteralPath $staged -PathType Container)) { exit 2 }
if (-not (Test-Path -LiteralPath (Join-Path $staged $exe) -PathType Leaf)) { exit 2 }
while (Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 200 }
Start-Sleep -Milliseconds 500
if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }
try { Move-Item -LiteralPath $install -Destination $backup } catch { exit 1 }
try { Move-Item -LiteralPath $staged -Destination $install } catch {
  Move-Item -LiteralPath $backup -Destination $install -ErrorAction SilentlyContinue
  exit 1
}
Start-Process -FilePath (Join-Path $install $exe) | Out-Null
$planPath = [string]$args[0]
if ($planPath.Contains('..')) { exit 0 }
$work = Split-Path -Parent $planPath
$leaf = Split-Path -Leaf $work
if ($leaf.StartsWith('agora-update-') -and -not (Test-Reparse $work)) {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
`;
