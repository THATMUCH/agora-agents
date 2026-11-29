// Fabrique l'application à double-cliquer (pour cette machine) dans local/dist/releases, après `npm run local:build`.
// Signature « locale » seulement : distribuer à d'autres Mac demande un certificat Apple payant et la notarisation.
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const electronVersion = JSON.parse(readFileSync(join(here, "..", "node_modules", "electron", "package.json"), "utf8")).version;

const [folder] = await packager({
  dir: join(here, "dist", "app"),
  out: join(here, "dist", "releases"),
  name: "Agora Agents",
  appBundleId: "local.agora-agents",
  electronVersion,
  asar: true,
  prune: false,
  overwrite: true,
  // Seul ce que l'application utilise : pas les doublons destinés au terminal et aux tests.
  ignore: [/^\/(cli|server)\.cjs$/],
});

if (process.platform === "darwin") {
  const app = join(folder, "Agora Agents.app");
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  console.log(`Application prête : ${app}`);
} else console.log(`Application prête dans ${folder}`);
