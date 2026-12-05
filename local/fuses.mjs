// Electron "fuses" for the released app: switches burned into the program that remove ways to turn it into
// something else. They matter here because an approved bot command runs with your rights, and without these
// switches any program on the machine could start the app's own binary as a plain Node.js interpreter.
import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * @param {{ platform: string, hostPlatform: string }} target
 * The asar integrity check needs its digest written into the app at packaging time. @electron/packager does that
 * for macOS only, and only on a macOS host, so the check is switched on in that case and left off elsewhere
 * (switching it on without a digest would stop the app from starting).
 */
export function fusePlan({ platform, hostPlatform }) {
  return {
    version: FuseVersion.V1,
    // The app binary cannot be run as plain Node.js with ELECTRON_RUN_AS_NODE.
    [FuseV1Options.RunAsNode]: false,
    // NODE_OPTIONS and --inspect cannot inject code into the app.
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    // The app only loads its code from app.asar, never from a loose folder put next to it.
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    // GrantFileProtocolExtraPrivileges stays as Electron ships it (on): the app opens its own settings and panel pages
    // with loadFile, and with this fuse off Electron cannot load them from app.asar (ERR_FILE_NOT_FOUND).
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: platform === "darwin" && hostPlatform === "darwin",
  };
}

/** The program file inside a folder written by @electron/packager. */
export function executableIn(folder, platform) {
  if (platform === "darwin") return join(folder, "Agora Agents.app", "Contents", "MacOS", "Agora Agents");
  if (platform === "win32") return join(folder, "Agora Agents.exe");
  const candidates = readdirSync(folder).filter((name) => {
    const path = join(folder, name);
    return statSync(path).isFile() && !name.includes(".") && !["chrome-sandbox", "chrome_crashpad_handler"].includes(name) && (statSync(path).mode & 0o111) !== 0;
  });
  if (candidates.length !== 1) throw new Error(`Expected one program in ${folder}, found: ${candidates.join(", ") || "none"}`);
  return join(folder, candidates[0]);
}

/** Burns the fuses into the packaged program. On macOS arm64 this also restores a valid ad-hoc signature. */
export async function applyFuses(folder, target) {
  await flipFuses(executableIn(folder, target.platform), { ...fusePlan(target), resetAdHocDarwinSignature: target.platform === "darwin" });
}
