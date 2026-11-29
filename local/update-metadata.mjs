// Write the electron-updater channel file for one packaged archive.
// The file names the archive already published for the website and the SHA-512 the app checks.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archiveFileName } from "./package-options.mjs";
import { feedFileName, serializeLatestYml, sha512File, validateReleaseTag } from "./updates.mjs";

const here = dirname(fileURLToPath(import.meta.url));

export async function writeUpdateMetadata({ archivePath, platform, arch, version, releaseDate, releasesDir }) {
  const fileName = basename(archivePath);
  if (fileName !== archiveFileName(platform, arch)) throw new Error(`archive name ${fileName}`);
  const yml = serializeLatestYml({
    version,
    fileName,
    sha512: await sha512File(archivePath),
    size: statSync(archivePath).size,
    releaseDate,
  });
  const feed = feedFileName(platform, arch);
  if (!feed) throw new Error(`no channel file for ${platform} ${arch}`);
  const dest = join(releasesDir, feed);
  writeFileSync(dest, yml);
  return dest;
}

async function main() {
  const { version } = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
  validateReleaseTag(process.env, version);
  const platform = process.env.AGORA_PLATFORM;
  const arch = process.env.AGORA_ARCH;
  if (!platform || !arch) {
    console.error("AGORA_PLATFORM and AGORA_ARCH are required");
    process.exit(1);
  }
  const releasesDir = join(here, "dist", "releases");
  const dest = await writeUpdateMetadata({
    archivePath: join(releasesDir, archiveFileName(platform, arch)),
    platform,
    arch,
    version,
    releaseDate: new Date().toISOString(),
    releasesDir,
  });
  console.log(dest);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
