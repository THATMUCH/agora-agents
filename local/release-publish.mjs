// Publish desktop archives to a GitHub Release with the runner's gh CLI.
// Stable publishes require a tag that already exists. Only the nightly tag is created here.
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { CHECKSUM_FILE, resolveAsset, writeSha256Sums } from "./checksums.mjs";
import { NIGHTLY_TAG, UPSTREAM_REPOSITORY, assertSha, assertStableTag } from "./release-plan.mjs";

const REQUIRED_ARCHIVES = [
  "Agora-Agents-darwin-arm64.zip",
  "Agora-Agents-win32-x64.zip",
  "Agora-Agents-linux-x64.tar.gz",
];
const REQUIRED_METADATA = ["latest-mac.yml", "latest.yml", "latest-linux.yml"];
const ARCHIVE_NAME = /^Agora-Agents-(darwin|win32|linux)-(x64|arm64)\.(zip|tar\.gz)$/;
const METADATA_NAME = /^latest(?:-mac|-linux(?:-[a-z0-9]+)?)?\.yml$/;

export function selectReleaseFiles(names, kind) {
  if (kind !== "nightly" && kind !== "stable") throw new Error("kind");
  const archives = names.filter((name) => ARCHIVE_NAME.test(name)).sort();
  const metadata = kind === "stable" ? names.filter((name) => METADATA_NAME.test(name)).sort() : [];
  for (const required of REQUIRED_ARCHIVES) {
    if (!archives.includes(required)) throw new Error(`missing ${required}`);
  }
  if (kind === "stable") {
    for (const required of REQUIRED_METADATA) {
      if (!metadata.includes(required)) throw new Error(`missing ${required}`);
    }
  }
  return [...archives, ...metadata];
}

export function stablePreamble() {
  return [
    "Unsigned desktop builds for macOS (Apple silicon), Windows (x64), and Linux (x64). Your operating system may warn you before the app opens.",
    "",
    "The `latest-mac.yml`, `latest.yml`, and `latest-linux.yml` files are the update manifests for those archives. macOS builds are unsigned, so the app opens the release page instead of installing the update.",
    "",
    "`SHA256SUMS` lists a SHA-256 digest for every archive and update manifest. Check it with `sha256sum -c SHA256SUMS`.",
  ].join("\n");
}

export function stableNotes(preamble, generated) {
  const extra = String(generated ?? "").trim();
  if (!extra) return `${preamble.trim()}\n`;
  return `${preamble.trim()}\n\n${extra}\n`;
}

export function nightlyNotes({ sha, repository }) {
  assertSha(sha);
  if (repository !== UPSTREAM_REPOSITORY) throw new Error("repository");
  const url = `https://github.com/${repository}/commit/${sha}`;
  return [
    "Rolling unsigned desktop build from `main`.",
    "",
    `Built from commit [${sha}](${url}).`,
    "",
    "This is a pre-release. It is not the latest release.",
    "The packaged app checks only the latest stable release, so it does not offer this build.",
    "macOS builds are unsigned. The system may warn before the app opens, and the app cannot install the update itself.",
    "",
    "`SHA256SUMS` is a SHA-256 digest of each archive. Check it with `sha256sum -c SHA256SUMS`.",
    "",
  ].join("\n");
}

export function parseFlag(value, name) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new Error(name);
}

export function assertPublishRequest({ kind, tag, sha, prerelease, makeLatest, repository }) {
  if (repository !== UPSTREAM_REPOSITORY) throw new Error("repository");
  assertSha(sha);
  if (kind === "nightly") {
    if (tag !== NIGHTLY_TAG) throw new Error("tag");
    if (prerelease !== true || makeLatest !== false) throw new Error("channel");
    return;
  }
  if (kind === "stable") {
    assertStableTag(tag);
    const expectPre = tag.includes("-");
    if (prerelease !== expectPre || makeLatest !== !expectPre) throw new Error("channel");
    return;
  }
  throw new Error("kind");
}

export function redactSecrets(text) {
  return String(text)
    .replace(/\b(ghp_|github_pat_|gho_|ghu_|ghs_|ghr_)[A-Za-z0-9_]+/g, "$1[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(GH_TOKEN|GITHUB_TOKEN)=\S+/g, "$1=[redacted]");
}

export function staleAssetNames(remoteNames, assetPaths) {
  const keep = new Set(assetPaths.map((file) => basename(file)));
  const stale = [];
  for (const name of remoteNames) {
    if (typeof name !== "string" || !/^[A-Za-z0-9._+-]+$/.test(name) || name !== basename(name)) throw new Error("asset");
    if (!keep.has(name)) stale.push(name);
  }
  return stale.sort();
}

export function generateNotesArgs(tag, repository) {
  assertStableTag(tag);
  if (repository !== UPSTREAM_REPOSITORY) throw new Error("repository");
  return ["api", "--method", "POST", `repos/${repository}/releases/generate-notes`, "-f", `tag_name=${tag}`];
}

export function releaseCommands({ kind, tag, sha, notesFile, assets, repository, exists, remoteNames }) {
  assertPublishRequest({
    kind,
    tag,
    sha,
    prerelease: kind === "nightly" || tag.includes("-"),
    makeLatest: kind === "stable" && !tag.includes("-"),
    repository,
  });
  if (!assets.length) throw new Error("assets");
  if (assets.some((file) => basename(file) === CHECKSUM_FILE) === false) throw new Error("checksum");
  if (kind === "nightly" && assets.some((file) => file.endsWith(".yml"))) throw new Error("metadata");
  const repo = ["--repo", repository];
  const title = kind === "nightly" ? "Nightly" : tag;
  const commands = [];
  if (!exists) {
    const args = ["release", "create", tag, "--title", title, "--notes-file", notesFile, ...repo];
    if (kind === "nightly") args.push("--target", sha, "--prerelease", "--latest=false");
    else if (tag.includes("-")) args.push("--verify-tag", "--prerelease", "--latest=false");
    else args.push("--verify-tag", "--latest");
    args.push(...assets);
    commands.push(args);
  } else {
    const edit = ["release", "edit", tag, "--title", title, "--notes-file", notesFile, ...repo];
    if (kind === "stable") edit.push("--verify-tag");
    if (kind === "nightly" || tag.includes("-")) edit.push("--prerelease", "--latest=false");
    else edit.push("--prerelease=false", "--latest");
    commands.push(edit);
    for (const asset of assets) commands.push(["release", "upload", tag, asset, "--clobber", ...repo]);
    for (const name of staleAssetNames(remoteNames || [], assets)) {
      commands.push(["release", "delete-asset", tag, name, "--yes", ...repo]);
    }
  }
  if (kind === "nightly") {
    commands.push([
      "api",
      "--method",
      "PATCH",
      `repos/${repository}/git/refs/tags/${tag}`,
      "-f",
      `sha=${sha}`,
      "-F",
      "force=true",
    ]);
  }
  return commands;
}

function errorText(error) {
  const stderr = error && error.stderr != null ? String(error.stderr) : "";
  const message = error && error.message ? String(error.message) : "";
  return redactSecrets(`${stderr}\n${message}`);
}

function runGh(execFile, args, { missingOk = false } = {}) {
  try {
    const stdout = execFile("gh", args, { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, stdout: stdout == null ? "" : String(stdout) };
  } catch (error) {
    const text = errorText(error);
    if (missingOk && /not found/i.test(text)) return { ok: false, stdout: "" };
    const status = error && typeof error === "object" && "status" in error ? error.status : 1;
    throw new Error(`gh ${args.slice(0, 2).join(" ")} failed (${status}): ${text.slice(0, 500)}`);
  }
}

function listedFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

export async function publishDesktopRelease({
  kind,
  tag,
  sha,
  prerelease,
  makeLatest,
  assetDir,
  execFile,
  repository = UPSTREAM_REPOSITORY,
}) {
  assertPublishRequest({ kind, tag, sha, prerelease, makeLatest, repository });
  const names = selectReleaseFiles(listedFiles(assetDir), kind);
  const checksum = await writeSha256Sums(assetDir, names);
  const assets = [...names.map((name) => resolveAsset(assetDir, name)), checksum];
  const view = runGh(execFile, ["release", "view", tag, "--repo", repository, "--json", "tagName,assets,isPrerelease"], {
    missingOk: true,
  });
  let remoteNames = [];
  if (view.ok) {
    const payload = JSON.parse(view.stdout);
    if (!payload || !Array.isArray(payload.assets)) throw new Error("assets");
    remoteNames = payload.assets.map((asset) => {
      if (!asset || typeof asset.name !== "string") throw new Error("assets");
      return asset.name;
    });
  }
  let notes;
  if (kind === "stable") {
    const generated = runGh(execFile, generateNotesArgs(tag, repository));
    const parsed = JSON.parse(generated.stdout);
    if (!parsed || typeof parsed.body !== "string") throw new Error("notes");
    notes = stableNotes(stablePreamble(), parsed.body);
  } else {
    notes = nightlyNotes({ sha, repository });
  }
  const notesPath = resolveAsset(assetDir, ".release-notes.md");
  writeFileSync(notesPath, notes, { mode: 0o644 });
  const commands = releaseCommands({
    kind,
    tag,
    sha,
    notesFile: notesPath,
    assets,
    repository,
    exists: view.ok,
    remoteNames,
  });
  for (const args of commands) runGh(execFile, args);
  return { kind, tag, assets, notesFile: notesPath, commands };
}

async function main() {
  if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_REPOSITORY !== UPSTREAM_REPOSITORY) {
    throw new Error("refusing to publish outside THATMUCH/agora-agents");
  }
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) throw new Error("GH_TOKEN is not set");
  const assetDir = process.env.AGORA_ASSET_DIR;
  if (!assetDir) throw new Error("AGORA_ASSET_DIR");
  const result = await publishDesktopRelease({
    kind: process.env.AGORA_RELEASE_KIND,
    tag: process.env.AGORA_RELEASE_TAG,
    sha: process.env.AGORA_RELEASE_SHA,
    prerelease: parseFlag(process.env.AGORA_RELEASE_PRERELEASE, "prerelease"),
    makeLatest: parseFlag(process.env.AGORA_RELEASE_LATEST, "latest"),
    assetDir,
    execFile: execFileSync,
  });
  console.log(`publishing ${result.kind} ${result.tag} (${result.assets.length} files)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(redactSecrets(error instanceof Error ? error.message : error));
    process.exit(1);
  });
}
