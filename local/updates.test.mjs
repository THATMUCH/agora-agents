import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { archiveFileName } from "./package-options.mjs";
import { writeUpdateMetadata } from "./update-metadata.mjs";
import {
  APPLY_UPDATE_SH,
  CHECK_INTERVAL_MS,
  INITIAL_CHECK_DELAY_MS,
  MAX_ARCHIVE_BYTES,
  backupDirectoryName,
  canCheck,
  createUpdateWorkspace,
  assertSafeArchiveEntries,
  describeUpdate,
  downloadReleaseFile,
  extractArchive,
  fetchRelease,
  inspectUpdate,
  installDirectory,
  installFailedPrompt,
  isNewer,
  isAllowedUpdateUrl,
  packagedExecutableName,
  parseLatestYml,
  parseUpdatePreference,
  placeStagedApp,
  planFileContents,
  removeRealDirectory,
  removeUpdateWorkspace,
  writeExclusiveFile,
  releasePageUrl,
  restartPrompt,
  serializeLatestYml,
  serializeUpdatePreference,
  sha512File,
  stableUpdateFeedUrl,
  shouldAutoCheck,
  stageDirectoryName,
  tagMatchesVersion,
  updateDelivery,
  validateReleaseTag,
} from "./updates.mjs";

test("automatic checks run only for a packaged app, and the setting can turn them off", () => {
  assert.equal(shouldAutoCheck({ packaged: true, defaultApp: false, enabled: true }), true);
  assert.equal(shouldAutoCheck({ packaged: false, defaultApp: false, enabled: true }), false);
  assert.equal(shouldAutoCheck({ packaged: true, defaultApp: true, enabled: true }), false);
  assert.equal(shouldAutoCheck({ packaged: true, defaultApp: false, enabled: false }), false);
  assert.equal(canCheck({ packaged: false, defaultApp: true }), false);
  assert.equal(canCheck({ packaged: true, defaultApp: false }), true);
  assert.equal(parseUpdatePreference(null).enabled, true);
  assert.equal(parseUpdatePreference("{").enabled, true);
  assert.equal(parseUpdatePreference(serializeUpdatePreference(false)).enabled, false);
  assert.ok(INITIAL_CHECK_DELAY_MS >= 10_000);
  assert.equal(CHECK_INTERVAL_MS, 4 * 60 * 60 * 1000);
});

test("a newer stable version is offered, and a prerelease is not offered to a stable install", () => {
  assert.equal(isNewer("0.1.0", "0.2.0"), true);
  assert.equal(isNewer("0.1.0", "0.1.0"), false);
  assert.equal(isNewer("0.2.0", "0.1.9"), false);
  assert.equal(isNewer("0.1.0", "0.2.0-rc.1"), false);
  assert.equal(isNewer("0.1.0-rc.1", "0.1.0"), true);
  assert.equal(isNewer("v0.2.0", "0.3.0"), false);
});

test("Windows and Linux can install the matching archive; unsigned macOS only links to the release", () => {
  const linuxName = archiveFileName("linux", "x64");
  assert.deepEqual(updateDelivery({ platform: "linux", arch: "x64", fileName: linuxName }), { mode: "install" });
  assert.deepEqual(updateDelivery({ platform: "win32", arch: "x64", fileName: archiveFileName("win32", "x64") }), { mode: "install" });
  assert.deepEqual(updateDelivery({ platform: "darwin", arch: "arm64", fileName: archiveFileName("darwin", "arm64") }), {
    mode: "link",
    reason: "unsigned-macos",
  });
  assert.deepEqual(updateDelivery({ platform: "linux", arch: "arm64", fileName: linuxName }), {
    mode: "link",
    reason: "asset-mismatch",
  });
  assert.equal(packagedExecutableName("linux"), "Agora Agents");
  assert.equal(packagedExecutableName("win32"), "Agora Agents.exe");
  assert.equal(packagedExecutableName("darwin"), null);
  assert.equal(installDirectory("/opt/Agora Agents-linux-x64/Agora Agents", "linux"), "/opt/Agora Agents-linux-x64");
  assert.equal(installDirectory("/usr/bin/electron", "linux"), null);
});

test("the install prompt asks before replacing the app, and macOS points at the release", () => {
  const install = describeUpdate({ current: "0.1.0", next: "0.2.0", reason: "install" });
  assert.equal(install.confirm, "Installer");
  assert.equal(install.dismiss, "Plus tard");
  assert.match(install.detail, /ne redémarre que si tu le demandes/);
  const mac = describeUpdate({ current: "0.1.0", next: "0.2.0", reason: "unsigned-macos" });
  assert.equal(mac.confirm, "Voir la version");
  assert.match(mac.detail, /pas signée/);
  assert.match(mac.detail, /macOS/);
  assert.match(restartPrompt("0.2.0").detail, /Rien ne change/);
  assert.match(installFailedPrompt().message, /Rien n'a été remplacé/);
});

test("channel metadata round-trips and rejects aliases, foreign names, and a bad digest", () => {
  const fileName = archiveFileName("linux", "x64");
  const sha512 = createHash("sha512").update("agora").digest("base64");
  const yml = serializeLatestYml({
    version: "0.2.0",
    fileName,
    sha512,
    size: 120,
    releaseDate: "2026-11-29T13:00:00.000Z",
  });
  assert.deepEqual(parseLatestYml(yml), {
    version: "0.2.0",
    fileName,
    sha512,
    size: 120,
    releaseDate: "2026-11-29T13:00:00.000Z",
  });
  assert.throws(() => parseLatestYml(yml.replace("sha512:", "sha512: &a\nextra: *a\nsha512-dup:")), /metadata/);
  assert.throws(() => parseLatestYml(yml.replace(fileName, "https://evil.example/app.tar.gz")), /metadata/);
  assert.throws(() => parseLatestYml(yml.replace(`size: 120`, `size: ${MAX_ARCHIVE_BYTES + 1}`)), /metadata/);
});

test("a release tag must be the package version with a v prefix", () => {
  assert.equal(tagMatchesVersion("v0.2.0", "0.2.0"), true);
  assert.equal(tagMatchesVersion("v0.2.0-rc.1", "0.2.0-rc.1"), true);
  assert.equal(tagMatchesVersion("v0.2.0", "0.1.0"), false);
  assert.equal(tagMatchesVersion("0.2.0", "0.2.0"), false);
  assert.doesNotThrow(() => validateReleaseTag({ GITHUB_REF: "refs/heads/main" }, "0.1.0"));
  assert.doesNotThrow(() => validateReleaseTag({ GITHUB_REF: "refs/tags/v0.1.0" }, "0.1.0"));
  assert.throws(() => validateReleaseTag({ GITHUB_REF: "refs/tags/v0.2.0" }, "0.1.0"), /tag/);
});

test("the feed is read from this repository and a redirect off GitHub is refused", async () => {
  const fileName = archiveFileName("win32", "x64");
  const sha512 = createHash("sha512").update("agora-win").digest("base64");
  const yml = serializeLatestYml({
    version: "0.2.0",
    fileName,
    sha512,
    size: 4,
    releaseDate: "2026-11-29T13:00:00.000Z",
  });
  const feed = "https://github.com/THATMUCH/agora-agents/releases/latest/download/latest.yml";
  const tagged = "https://github.com/THATMUCH/agora-agents/releases/download/v0.2.0/latest.yml";
  const cdn = "https://release-assets.githubusercontent.com/asset/latest.yml";
  const routes = new Map([
    [feed, { status: 302, headers: { location: tagged } }],
    [tagged, { status: 302, headers: { location: cdn } }],
    [cdn, { status: 200, body: yml }],
  ]);
  const fetched = await inspectUpdate({
    platform: "win32",
    arch: "x64",
    currentVersion: "0.1.0",
    fetch: fakeFetch(routes),
  });
  assert.equal(fetched.state, "available");
  assert.equal(fetched.version, "0.2.0");
  assert.equal(fetched.tag, "v0.2.0");
  assert.equal(fetched.delivery.mode, "install");
  assert.equal(fetched.pageUrl, "https://github.com/THATMUCH/agora-agents/releases/tag/v0.2.0");

  routes.set(tagged, { status: 302, headers: { location: "https://evil.example/latest.yml" } });
  await assert.rejects(fetchRelease(feed, { fetch: fakeFetch(routes) }), /redirect/);
});

test("the same version is not an update, and the archive digest is checked before the file is kept", async () => {
  const fileName = archiveFileName("linux", "x64");
  const body = Buffer.from("agora-linux-archive");
  const sha512 = createHash("sha512").update(body).digest("base64");
  const yml = serializeLatestYml({ version: "0.1.0", fileName, sha512, size: body.length, releaseDate: "2026-11-29T13:00:00.000Z" });
  const current = await inspectUpdate({
    platform: "linux",
    arch: "x64",
    currentVersion: "0.1.0",
    fetch: fakeFetch(feedRoutes("latest-linux.yml", "v0.1.0", yml)),
  });
  assert.equal(current.state, "current");

  const root = mkdtempSync(join(tmpdir(), "agora-update-"));
  const dest = join(root, fileName);
  try {
    const saved = await downloadReleaseFile({
      tag: "v0.2.0",
      fileName,
      sha512,
      size: body.length,
      dest,
      fetch: fakeFetch(new Map([[assetUrl("v0.2.0", fileName), { status: 200, body }]])),
    });
    assert.equal(saved.size, body.length);
    assert.equal(await sha512File(dest), sha512);
    const flipped = Buffer.from(body);
    flipped[0] ^= 0xff;
    await assert.rejects(
      downloadReleaseFile({
        tag: "v0.2.0",
        fileName,
        sha512,
        size: flipped.length,
        dest,
        fetch: fakeFetch(new Map([[assetUrl("v0.2.0", fileName), { status: 200, body: flipped }]])),
      }),
      /integrity/,
    );
    assert.throws(() => readFileSync(dest));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a staged archive replaces the install directory only through the helper, after the process exits", async () => {
  const root = mkdtempSync(join(tmpdir(), "agora-apply-"));
  const install = join(root, "Agora Agents-linux-x64");
  const extracted = join(root, "extracted");
  const marker = join(root, "launched");
  mkdirSync(join(extracted, "Agora Agents-linux-x64"), { recursive: true });
  mkdirSync(install);
  writeFileSync(join(install, "old.txt"), "old");
  const stagedSource = join(extracted, "Agora Agents-linux-x64");
  writeFileSync(join(stagedSource, "new.txt"), "new");
  writeFileSync(join(stagedSource, "Agora Agents"), `#!/bin/sh\necho ok > ${JSON.stringify(marker)}\n`);
  try {
    const placed = placeStagedApp({ extractedRoot: extracted, installDir: install, executableName: "Agora Agents" });
    assert.equal(placed.stagedDir, stageDirectoryName(install));
    assert.equal(placed.backupDir, backupDirectoryName(install));
    const child = spawn("sleep", ["30"], { stdio: "ignore" });
    const pid = child.pid;
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    const plan = join(root, "plan");
    writeFileSync(plan, planFileContents({ pid, installDir: install, stagedDir: placed.stagedDir, backupDir: placed.backupDir, executableName: "Agora Agents" }));
    const script = join(root, "apply.sh");
    writeFileSync(script, APPLY_UPDATE_SH, { mode: 0o700 });
    await run(script, [plan]);
    assert.equal(readFileSync(join(install, "new.txt"), "utf8"), "new");
    assert.equal(readFileSync(join(placed.backupDir, "old.txt"), "utf8"), "old");
    const launched = await waitForFile(marker);
    assert.equal(launched.trim(), "ok");
    assert.throws(() => planFileContents({ pid: 1, installDir: install, stagedDir: placed.stagedDir, backupDir: placed.backupDir, executableName: "../evil" }), /executable/);

    const link = join(root, "linked");
    symlinkSync(install, link);
    const linkedPlan = join(root, "linked.plan");
    writeFileSync(linkedPlan, [String(pid), link, placed.stagedDir, backupDirectoryName(link), "Agora Agents"].join("\n") + "\n");
    const failed = spawn("/bin/sh", [script, linkedPlan], { stdio: "ignore" });
    const code = await new Promise((resolve) => failed.once("exit", resolve));
    assert.notEqual(code, 0);
    assert.equal(readFileSync(join(install, "new.txt"), "utf8"), "new");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an extracted symlink is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "agora-symlink-"));
  const pack = join(root, "pack");
  mkdirSync(pack);
  writeFileSync(join(pack, "Agora Agents"), "#!/bin/sh\n");
  symlinkSync("/tmp", join(pack, "escape"));
  const archive = join(root, "app.tar.gz");
  const dest = join(root, "out");
  mkdirSync(dest);
  try {
    execFileSync("tar", ["-czf", archive, "-C", root, "pack"]);
    assert.throws(() => extractArchive({ archive, destDir: dest, platform: "linux" }), /archive/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a private update directory refuses a pre-existing symlink", () => {
  const parent = mkdtempSync(join(tmpdir(), "agora-owner-"));
  const secret = join(parent, "secret");
  writeFileSync(secret, "keep");
  const planted = join(parent, "planted");
  symlinkSync(secret, planted);
  const real = mkdtempSync(join(parent, "real-"));
  writeFileSync(join(real, "keep.txt"), "keep");
  const linked = join(parent, "agora-update-planted");
  symlinkSync(real, linked);
  try {
    assert.throws(() => writeExclusiveFile(planted, "replaced", 0o600), /symlink/);
    assert.equal(readFileSync(secret, "utf8"), "keep");
    assert.throws(() => removeUpdateWorkspace(linked), /symlink/);
    assert.throws(() => removeRealDirectory(linked), /symlink/);
    assert.equal(readFileSync(join(real, "keep.txt"), "utf8"), "keep");

    const first = createUpdateWorkspace(parent);
    const second = createUpdateWorkspace(parent);
    assert.notEqual(first, second);
    assert.equal(basename(first).startsWith("agora-update-"), true);
    assert.equal(lstatSync(first).isDirectory(), true);
    assert.equal(lstatSync(first).isSymbolicLink(), false);
    assert.equal(lstatSync(first).mode & 0o777, 0o700);
    const script = join(first, "apply.sh");
    writeExclusiveFile(script, "#!/bin/sh\nexit 0\n", 0o700);
    writeExclusiveFile(join(first, "plan"), "1\n", 0o600);
    assert.throws(() => writeExclusiveFile(script, "tamper\n", 0o700), /EEXIST/);
    assert.equal(readFileSync(script, "utf8"), "#!/bin/sh\nexit 0\n");
    removeUpdateWorkspace(first);
    assert.throws(() => lstatSync(first));
    assert.equal(readFileSync(secret, "utf8"), "keep");
    assert.equal(readFileSync(join(real, "keep.txt"), "utf8"), "keep");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("archive entries have to stay inside one folder", () => {
  assert.equal(
    assertSafeArchiveEntries(["Agora Agents-linux-x64/", "Agora Agents-linux-x64/Agora Agents"]),
    "Agora Agents-linux-x64",
  );
  assert.throws(() => assertSafeArchiveEntries(["ok/app", "../etc/passwd"]), /archive/);
  assert.throws(() => assertSafeArchiveEntries(["/etc/passwd"]), /archive/);
  assert.throws(() => assertSafeArchiveEntries(["ok/app", "other/app"]), /archive/);
});

test("channel file for an archive records the name and the sha512", async () => {
  const root = mkdtempSync(join(tmpdir(), "agora-meta-"));
  const fileName = archiveFileName("darwin", "arm64");
  const archive = join(root, fileName);
  writeFileSync(archive, "zip-bytes");
  try {
    const dest = await writeUpdateMetadata({
      archivePath: archive,
      platform: "darwin",
      arch: "arm64",
      version: "0.2.0",
      releaseDate: "2026-11-29T13:00:00.000Z",
      releasesDir: root,
    });
    assert.equal(dest, join(root, "latest-mac.yml"));
    const parsed = parseLatestYml(readFileSync(dest, "utf8"));
    assert.equal(parsed.fileName, fileName);
    assert.equal(parsed.sha512, createHash("sha512").update("zip-bytes").digest("base64"));
    assert.equal(parsed.size, "zip-bytes".length);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the updater follows the latest stable feed and ignores the nightly tag", () => {
  assert.equal(stableUpdateFeedUrl("darwin", "arm64"), "https://github.com/THATMUCH/agora-agents/releases/latest/download/latest-mac.yml");
  assert.equal(stableUpdateFeedUrl("win32", "x64"), "https://github.com/THATMUCH/agora-agents/releases/latest/download/latest.yml");
  assert.equal(stableUpdateFeedUrl("linux", "x64"), "https://github.com/THATMUCH/agora-agents/releases/latest/download/latest-linux.yml");
  assert.equal(isAllowedUpdateUrl(stableUpdateFeedUrl("linux", "x64")), true);
  assert.equal(isAllowedUpdateUrl("https://github.com/THATMUCH/agora-agents/releases/download/nightly/latest-linux.yml"), false);
  assert.equal(releasePageUrl("nightly"), null);
});

test("the release workflow publishes channel files and the same archives as before", () => {
  const text = readFileSync(new URL("../.github/workflows/desktop-release.yml", import.meta.url), "utf8");
  const publish = readFileSync(new URL("./release-publish.mjs", import.meta.url), "utf8");
  assert.match(text, /node local\/update-metadata\.mjs/);
  assert.match(text, /latest\*\.yml/);
  assert.match(text, /--unsigned/);
  assert.match(publish, /Agora-Agents-darwin-arm64\.zip/);
  assert.match(publish, /Agora-Agents-win32-x64\.zip/);
  assert.match(publish, /Agora-Agents-linux-x64\.tar\.gz/);
  assert.match(publish, /latest-mac\.yml/);
  assert.match(publish, /SHA256SUMS/);
});

function assetUrl(tag, fileName) {
  return `https://github.com/THATMUCH/agora-agents/releases/download/${tag}/${fileName}`;
}

function feedRoutes(file, tag, body) {
  const feed = `https://github.com/THATMUCH/agora-agents/releases/latest/download/${file}`;
  const tagged = `https://github.com/THATMUCH/agora-agents/releases/download/${tag}/${file}`;
  return new Map([
    [feed, { status: 302, headers: { location: tagged } }],
    [tagged, { status: 200, body }],
  ]);
}

function fakeFetch(routes) {
  return async (url) => {
    const hit = routes.get(url);
    if (!hit) return { status: 404, headers: new Headers(), body: null };
    const headers = new Headers(hit.headers || {});
    const body = hit.body == null ? null : hit.body;
    return {
      status: hit.status,
      headers,
      body: body == null ? null : new Response(body).body,
      arrayBuffer: async () => Buffer.from(body),
    };
  };
}

function run(script, args) {
  const child = spawn("/bin/sh", [script, ...args], { stdio: "inherit" });
  return new Promise((resolve, reject) => {
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`script exited ${code}`))));
  });
}

async function waitForFile(file) {
  const started = Date.now();
  while (Date.now() - started < 3000) {
    try {
      return readFileSync(file, "utf8");
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw new Error(`timed out waiting for ${file}`);
}
