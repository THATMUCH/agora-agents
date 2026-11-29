export const LATEST_RELEASE_API = "https://api.github.com/repos/THATMUCH/agora-agents/releases/latest";
export const RELEASES_PAGE = "https://github.com/THATMUCH/agora-agents/releases";

const DOWNLOAD_PREFIX = "/thatmuch/agora-agents/releases/download/";
const RELEASE_PREFIX = "/thatmuch/agora-agents/releases";

const PRIMARY_KEY = {
  darwin: "download.forMac",
  win32: "download.forWindows",
  linux: "download.forLinux",
};

export const PLATFORM_KEY = {
  darwin: "download.mac",
  win32: "download.windows",
  linux: "download.linux",
};

function safeGithubUrl(value, prefix) {
  if (typeof value !== "string") return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) return null;
  if (!url.pathname.toLowerCase().startsWith(prefix)) return null;
  return url.toString();
}

export function detectDesktopOs(userAgent, platform, uaPlatform) {
  const ua = String(userAgent || "");
  if (/android|iphone|ipad|ipod|mobile/i.test(ua)) return null;
  const hint = `${uaPlatform || ""} ${platform || ""} ${ua}`.toLowerCase();
  // "darwin" contains the letters "win"; a word boundary keeps that from matching Windows.
  if (/\bwin/.test(hint)) return "win32";
  if (hint.includes("mac") || hint.includes("darwin")) return "darwin";
  if (hint.includes("linux") || hint.includes("x11")) return "linux";
  return null;
}

export function detectArch(userAgent, uaArch) {
  const blob = `${uaArch || ""} ${userAgent || ""}`.toLowerCase();
  if (/arm64|aarch64|(^|[^a-z0-9])arm([^a-z0-9]|$)/.test(blob)) return "arm64";
  if (/x86_64|x64|amd64|win64/.test(blob)) return "x64";
  return null;
}

function classify(name) {
  const lower = String(name || "").toLowerCase();
  // Channel files (latest-linux.yml and the rest) are for the app updater, not the download button.
  if (/\.(yml|yaml|blockmap)$/.test(lower)) return { os: null, arch: null };
  let os = null;
  if (/(^|[^a-z])(darwin|macos|osx)([^a-z]|$)/.test(lower)) os = "darwin";
  else if (/(^|[^a-z])(win32|win64|windows)([^a-z]|$)/.test(lower)) os = "win32";
  else if (/(^|[^a-z])linux([^a-z]|$)/.test(lower)) os = "linux";
  else if (/\.(exe|msi)$/.test(lower)) os = "win32";
  else if (/\.dmg$/.test(lower)) os = "darwin";
  else if (/\.(appimage|deb|rpm)$/.test(lower)) os = "linux";
  let arch = null;
  if (/arm64|aarch64/.test(lower)) arch = "arm64";
  else if (/x64|amd64|x86_64/.test(lower)) arch = "x64";
  else if (/(^|[^a-z])(ia32|x86|i686)([^a-z]|$)/.test(lower)) arch = "ia32";
  return { os, arch };
}

function soon() {
  return {
    state: "soon",
    version: null,
    primary: { href: RELEASES_PAGE, labelKey: "download.releases" },
    platforms: [],
    showUnsigned: false,
  };
}

export function planDownload({ status, release, os, arch }) {
  if (status !== 200 || !release || typeof release !== "object") return soon();
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const platforms = [];
  for (const item of assets) {
    if (!item || typeof item.name !== "string") continue;
    const href = safeGithubUrl(item.browser_download_url, DOWNLOAD_PREFIX);
    const kind = classify(item.name);
    if (!href || !kind.os) continue;
    platforms.push({ os: kind.os, arch: kind.arch, href, name: item.name });
  }
  if (!platforms.length) return soon();

  const forOs = os ? platforms.filter((item) => item.os === os) : [];
  const match = (arch && forOs.find((item) => item.arch === arch)) || forOs[0] || null;
  const page = safeGithubUrl(release.html_url, RELEASE_PREFIX) || RELEASES_PAGE;
  return {
    state: "ready",
    version: typeof release.tag_name === "string" ? release.tag_name : null,
    primary: match ? { href: match.href, labelKey: PRIMARY_KEY[match.os] } : { href: page, labelKey: "download.releases" },
    platforms,
    showUnsigned: true,
  };
}
