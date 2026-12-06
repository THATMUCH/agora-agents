// Package the double-click app into local/dist/releases, after `npm run local:build`.
// Defaults to this machine. A release build passes --platform, --arch, and --unsigned
// (or AGORA_PLATFORM, AGORA_ARCH, and AGORA_UNSIGNED=1). Arguments win over the environment.
// Ad-hoc codesign runs only for a darwin app built on darwin, and only when the build is not unsigned.
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyFuses } from "./fuses.mjs";
import { resolvePackageTarget } from "./package-options.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const electronVersion = JSON.parse(readFileSync(join(here, "..", "node_modules", "electron", "package.json"), "utf8")).version;
const out = join(here, "dist", "releases");
const { platform, arch, sign } = resolvePackageTarget(process.argv.slice(2), process.env, process);

rmSync(out, { recursive: true, force: true });

const [folder] = await packager({
  dir: join(here, "dist", "app"),
  out,
  name: "Agora Agents",
  appBundleId: "local.agora-agents",
  platform,
  arch,
  electronVersion,
  asar: true,
  prune: false,
  overwrite: true,
  // Seul ce que l'application utilise : pas les doublons destinés au terminal et aux tests.
  ignore: [/^\/(cli|server)\.cjs$/],
});

// Before any signature: changing the fuses changes the program file.
await applyFuses(folder, { platform, hostPlatform: process.platform });

if (sign) {
  const app = join(folder, "Agora Agents.app");
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  console.log(`Application prête : ${app}`);
} else console.log(`Application prête dans ${folder}`);
