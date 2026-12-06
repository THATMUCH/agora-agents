import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createArchive } from "./archive-release.mjs";
import { FuseV1Options } from "@electron/fuses";
import { fusePlan } from "./fuses.mjs";
import { archiveCommand, archiveFileName, resolvePackageTarget } from "./package-options.mjs";

const host = { platform: "linux", arch: "x64" };

test("packaging defaults to this machine and signs a Mac app built on a Mac", () => {
  assert.deepEqual(resolvePackageTarget([], {}, { platform: "darwin", arch: "arm64" }), {
    platform: "darwin",
    arch: "arm64",
    unsigned: false,
    sign: true,
  });
  assert.equal(resolvePackageTarget([], {}, host).sign, false);
});

test("environment and arguments choose the platform, arch, and an unsigned build", () => {
  const fromEnv = resolvePackageTarget([], { AGORA_PLATFORM: "win32", AGORA_ARCH: "arm64", AGORA_UNSIGNED: "1" }, host);
  assert.deepEqual(fromEnv, { platform: "win32", arch: "arm64", unsigned: true, sign: false });

  const fromArgs = resolvePackageTarget(
    ["--platform", "darwin", "--arch=arm64", "--unsigned"],
    { AGORA_PLATFORM: "linux", AGORA_ARCH: "x64" },
    { platform: "darwin", arch: "x64" },
  );
  assert.deepEqual(fromArgs, { platform: "darwin", arch: "arm64", unsigned: true, sign: false });
});

test("unknown platform, arch, or flag is rejected", () => {
  assert.throws(() => resolvePackageTarget(["--platform", "solaris"], {}, host), /platform/);
  assert.throws(() => resolvePackageTarget(["--arch", "mips"], {}, host), /arch/);
  assert.throws(() => resolvePackageTarget(["--sign"], {}, host), /Unknown argument/);
  assert.throws(() => resolvePackageTarget(["--platform"], {}, host), /--platform/);
});

test("release archives use a stable name per platform", () => {
  assert.equal(archiveFileName("darwin", "arm64"), "Agora-Agents-darwin-arm64.zip");
  assert.equal(archiveFileName("win32", "x64"), "Agora-Agents-win32-x64.zip");
  assert.equal(archiveFileName("linux", "x64"), "Agora-Agents-linux-x64.tar.gz");
});

test("each host archives with a tool that keeps the app intact", () => {
  const source = "/tmp/releases/Agora Agents-linux-x64";
  const dest = "/tmp/releases/Agora-Agents-linux-x64.tar.gz";
  assert.deepEqual(archiveCommand({ platform: "linux", hostPlatform: "linux", sourceDir: source, destFile: dest }), {
    cmd: "tar",
    args: ["-czf", dest, "-C", "/tmp/releases", "Agora Agents-linux-x64"],
  });
  assert.equal(
    archiveCommand({ platform: "darwin", hostPlatform: "darwin", sourceDir: source, destFile: dest }).cmd,
    "ditto",
  );
  assert.deepEqual(
    archiveCommand({ platform: "win32", hostPlatform: "win32", sourceDir: source, destFile: "/tmp/releases/Agora-Agents-win32-x64.zip" }).args.slice(0, 2),
    ["-a", "-cf"],
  );
});

test("archiving a packaged folder writes the named archive", () => {
  const root = mkdtempSync(join(tmpdir(), "agora-archive-"));
  const app = join(root, "Agora Agents-linux-x64");
  mkdirSync(app);
  writeFileSync(join(app, "marker.txt"), "agora");
  try {
    const dest = createArchive({ releasesDir: root, platform: "linux", arch: "x64", hostPlatform: "linux" });
    assert.equal(dest, join(root, "Agora-Agents-linux-x64.tar.gz"));
    const listing = execFileSync("tar", ["-tzf", dest], { encoding: "utf8" });
    assert.match(listing, /Agora Agents-linux-x64\/marker\.txt/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the release workflow builds three unsigned archives and publishes only for upstream", () => {
  const text = readFileSync(new URL("../.github/workflows/desktop-release.yml", import.meta.url), "utf8");
  assert.match(text, /tags:\s*\n\s*- ["']v\*/);
  assert.match(text, /workflow_dispatch:/);
  assert.match(text, /workflow_run:/);
  assert.match(text, /macos-latest/);
  assert.match(text, /windows-latest/);
  assert.match(text, /ubuntu-latest/);
  assert.match(text, /--unsigned/);
  assert.match(text, /actions\/checkout@v7/);
  assert.match(text, /actions\/setup-node@v7/);
  assert.match(text, /actions\/upload-artifact@v7/);
  assert.match(text, /actions\/download-artifact@v8/);
  assert.match(text, /concurrency:\n\s*group: desktop-release\n\s*cancel-in-progress: false/);
  assert.match(text, /THATMUCH\/agora-agents/);
  assert.match(text, /startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.doesNotMatch(text, /pull_request_target/);
  assert.doesNotMatch(text, /softprops\//);
  const uses = [...text.matchAll(/^\s*uses:\s*(\S+)/gm)].map((match) => match[1]);
  assert.ok(uses.length >= 4);
  for (const use of uses) assert.match(use, /^actions\//);
  const releaseJob = text.slice(text.indexOf("Publish GitHub Release"));
  assert.match(releaseJob, /contents:\s*write/);
  assert.match(releaseJob, /node local\/release-publish\.mjs/);
  const beforeRelease = text.slice(0, text.indexOf("Publish GitHub Release"));
  assert.doesNotMatch(beforeRelease, /contents:\s*write/);
  assert.match(beforeRelease, /node local\/release-plan\.mjs/);
});

test("released apps cannot be run as Node.js or have code injected", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    const plan = fusePlan({ platform, hostPlatform: "linux" });
    assert.equal(plan[FuseV1Options.RunAsNode], false, platform);
    assert.equal(plan[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false, platform);
    assert.equal(plan[FuseV1Options.EnableNodeCliInspectArguments], false, platform);
    assert.equal(plan[FuseV1Options.OnlyLoadAppFromAsar], true, platform);
  }
});

test("the app's own pages keep loading from app.asar: file protocol rights are not touched", () => {
  assert.equal(FuseV1Options.GrantFileProtocolExtraPrivileges in fusePlan({ platform: "darwin", hostPlatform: "darwin" }), false);
});

test("the asar integrity check is on only where packaging writes its digest (a Mac app built on a Mac)", () => {
  assert.equal(fusePlan({ platform: "darwin", hostPlatform: "darwin" })[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], true);
  assert.equal(fusePlan({ platform: "darwin", hostPlatform: "linux" })[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], false);
  assert.equal(fusePlan({ platform: "win32", hostPlatform: "win32" })[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], false);
  assert.equal(fusePlan({ platform: "linux", hostPlatform: "linux" })[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], false);
});
