import { basename, dirname } from "node:path";

const PLATFORMS = ["darwin", "win32", "linux"];
const ARCHES = ["x64", "arm64", "ia32", "armv7l", "universal"];

function take(argv, index, flag) {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

/**
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 * @param {{ platform: string, arch: string }} host
 */
export function resolvePackageTarget(argv, env, host) {
  let platform = env.AGORA_PLATFORM || host.platform;
  let arch = env.AGORA_ARCH || host.arch;
  let unsigned = env.AGORA_UNSIGNED === "1" || env.AGORA_UNSIGNED === "true";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--unsigned") {
      unsigned = true;
      continue;
    }
    const inline = arg.indexOf("=");
    const flag = inline === -1 ? arg : arg.slice(0, inline);
    const value = inline === -1 ? undefined : arg.slice(inline + 1);
    if (flag === "--platform" || flag === "--arch") {
      const chosen = value === undefined ? take(argv, i, flag) : value;
      if (!chosen) throw new Error(`${flag} needs a value`);
      if (value === undefined) i += 1;
      if (flag === "--platform") platform = chosen;
      else arch = chosen;
      continue;
    }
    throw new Error(`Unknown argument ${arg}`);
  }

  if (!PLATFORMS.includes(platform)) throw new Error(`Unsupported platform ${platform}`);
  if (!ARCHES.includes(arch)) throw new Error(`Unsupported arch ${arch}`);
  const sign = platform === "darwin" && host.platform === "darwin" && !unsigned;
  return { platform, arch, unsigned, sign };
}

export function archiveFileName(platform, arch) {
  const ext = platform === "linux" ? "tar.gz" : "zip";
  return `Agora-Agents-${platform}-${arch}.${ext}`;
}

/** Command that keeps symlinks and the .app bundle. macOS uses ditto; Windows uses bsdtar. */
export function archiveCommand({ platform, hostPlatform, sourceDir, destFile }) {
  if (platform !== "linux" && hostPlatform === "darwin") {
    return { cmd: "ditto", args: ["-c", "-k", "--keepParent", sourceDir, destFile] };
  }
  const parent = dirname(sourceDir);
  const base = basename(sourceDir);
  if (platform === "linux") return { cmd: "tar", args: ["-czf", destFile, "-C", parent, base] };
  return { cmd: "tar", args: ["-a", "-cf", destFile, "-C", parent, base] };
}
