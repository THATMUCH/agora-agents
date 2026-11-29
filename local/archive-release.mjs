// Zip or tar the single app folder left in local/dist/releases by package.mjs.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archiveCommand, archiveFileName } from "./package-options.mjs";

const here = dirname(fileURLToPath(import.meta.url));

export function findAppDir(releasesDir) {
  const dirs = readdirSync(releasesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (dirs.length !== 1) {
    throw new Error(`Expected one packaged app in ${releasesDir}, found ${dirs.length}`);
  }
  return join(releasesDir, dirs[0]);
}

export function createArchive({ releasesDir, platform, arch, hostPlatform, execFile = execFileSync }) {
  const sourceDir = findAppDir(releasesDir);
  const destFile = join(releasesDir, archiveFileName(platform, arch));
  const { cmd, args } = archiveCommand({ platform, hostPlatform, sourceDir, destFile });
  execFile(cmd, args, { stdio: "inherit" });
  return destFile;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const platform = process.env.AGORA_PLATFORM;
  const arch = process.env.AGORA_ARCH;
  if (!platform || !arch) {
    console.error("AGORA_PLATFORM and AGORA_ARCH are required");
    process.exit(1);
  }
  const dest = createArchive({
    releasesDir: join(here, "dist", "releases"),
    platform,
    arch,
    hostPlatform: process.platform,
  });
  console.log(dest);
}
