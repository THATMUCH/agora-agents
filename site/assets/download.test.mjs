import assert from "node:assert/strict";
import { test } from "node:test";
import { LATEST_RELEASE_API, RELEASES_PAGE, detectArch, detectDesktopOs, planDownload } from "./download.mjs";

const asset = (name) => ({
  name,
  browser_download_url: `https://github.com/THATMUCH/agora-agents/releases/download/v0.1.0/${name}`,
});

const release = {
  tag_name: "v0.1.0",
  html_url: "https://github.com/THATMUCH/agora-agents/releases/tag/v0.1.0",
  assets: [
    asset("Agora-Agents-darwin-arm64.zip"),
    asset("Agora-Agents-win32-x64.zip"),
    asset("Agora-Agents-linux-x64.tar.gz"),
  ],
};

test("the latest release is read from the public GitHub API", () => {
  assert.equal(LATEST_RELEASE_API, "https://api.github.com/repos/THATMUCH/agora-agents/releases/latest");
  assert.equal(RELEASES_PAGE, "https://github.com/THATMUCH/agora-agents/releases");
});

test("desktop OS detection ignores phones", () => {
  assert.equal(detectDesktopOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", "macOS"), "darwin");
  assert.equal(detectDesktopOs("", "darwin", ""), "darwin");
  assert.equal(detectDesktopOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", "Windows"), "win32");
  assert.equal(detectDesktopOs("Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64", "Linux"), "linux");
  assert.equal(detectDesktopOs("Mozilla/5.0 (Linux; Android 14)", "Linux armv8l", ""), null);
  assert.equal(detectDesktopOs("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)", "iPhone", ""), null);
  assert.equal(detectDesktopOs("Mozilla/5.0 (Macintosh; Intel Mac OS X) Mobile", "MacIntel", ""), null);
  assert.equal(detectArch("Mozilla/5.0", "arm"), "arm64");
  assert.equal(detectArch("Win64; x64", ""), "x64");
});

test("no release yet keeps the coming-soon state and points at the Releases page", () => {
  for (const status of [404, 0, 500]) {
    const plan = planDownload({ status, release: null, os: "darwin", arch: "arm64" });
    assert.equal(plan.state, "soon");
    assert.equal(plan.primary.href, RELEASES_PAGE);
    assert.equal(plan.primary.labelKey, "download.releases");
    assert.equal(plan.showUnsigned, false);
    assert.deepEqual(plan.platforms, []);
  }
});

test("a release offers the visitor's OS first and links every platform", () => {
  const plan = planDownload({ status: 200, release, os: "win32", arch: "x64" });
  assert.equal(plan.state, "ready");
  assert.equal(plan.version, "v0.1.0");
  assert.equal(plan.showUnsigned, true);
  assert.equal(plan.primary.href, release.assets[1].browser_download_url);
  assert.equal(plan.primary.labelKey, "download.forWindows");
  assert.deepEqual(
    plan.platforms.map((item) => item.os),
    ["darwin", "win32", "linux"],
  );
});

test("the only build for an OS is used when the arch does not match", () => {
  const plan = planDownload({ status: 200, release, os: "darwin", arch: "x64" });
  assert.equal(plan.primary.href, release.assets[0].browser_download_url);
  assert.equal(plan.primary.labelKey, "download.forMac");
});

test("a matching arch wins when several builds exist for one OS", () => {
  const both = {
    ...release,
    assets: [asset("Agora-Agents-darwin-arm64.zip"), asset("Agora-Agents-darwin-x64.zip")],
  };
  const intel = planDownload({ status: 200, release: both, os: "darwin", arch: "x64" });
  assert.match(intel.primary.href, /darwin-x64/);
  const apple = planDownload({ status: 200, release: both, os: "darwin", arch: "arm64" });
  assert.match(apple.primary.href, /darwin-arm64/);
});

test("an unknown OS falls back to the release page and still lists platforms", () => {
  const plan = planDownload({ status: 200, release, os: null, arch: null });
  assert.equal(plan.state, "ready");
  assert.equal(plan.primary.href, release.html_url);
  assert.equal(plan.primary.labelKey, "download.releases");
  assert.equal(plan.platforms.length, 3);
});

test("checksum files and update manifests are not offered as downloads", () => {
  const withSums = {
    ...release,
    assets: [asset("SHA256SUMS"), ...release.assets],
  };
  const plan = planDownload({ status: 200, release: withSums, os: "linux", arch: "x64" });
  assert.equal(plan.platforms.length, 3);
  assert.equal(plan.platforms.some((item) => item.name === "SHA256SUMS"), false);
});

test("update manifests are not offered as downloads, even when they are listed first", () => {
  const withManifests = {
    ...release,
    assets: [
      asset("latest-linux.yml"),
      asset("latest.yml"),
      asset("latest-mac.yml"),
      asset("latest-linux-arm64.yml"),
      ...release.assets,
    ],
  };
  for (const os of ["darwin", "win32", "linux"]) {
    const plan = planDownload({ status: 200, release: withManifests, os, arch: os === "darwin" ? "arm64" : "x64" });
    assert.equal(plan.platforms.length, 3);
    assert.equal(plan.platforms.some((item) => item.name.endsWith(".yml")), false);
    assert.match(plan.primary.href, os === "linux" ? /\.tar\.gz$/ : /\.zip$/);
  }
});

test("asset links stay on this repository's GitHub release downloads", () => {
  const poisoned = {
    tag_name: "v0.1.0",
    html_url: "https://evil.example/releases/tag/v0.1.0",
    assets: [
      { name: "Agora-Agents-linux-x64.tar.gz", browser_download_url: "https://evil.example/track.zip" },
      asset("Agora-Agents-linux-x64.tar.gz"),
    ],
  };
  const plan = planDownload({ status: 200, release: poisoned, os: "linux", arch: "x64" });
  assert.equal(plan.primary.href, poisoned.assets[1].browser_download_url);
  assert.equal(plan.platforms.length, 1);
  assert.equal(plan.primary.href.startsWith("https://github.com/THATMUCH/agora-agents/releases/download/"), true);
});
