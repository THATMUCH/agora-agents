// Construit l'application locale dans local/dist/app (tout est regroupé : ce dossier suffit à l'exécuter).
import { build as bundle } from "esbuild";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildUi } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const out = join(here, "dist", "app");
const functionsSrc = join(root, "functions", "src") + sep;

/** Le code serveur est repris tel quel ; seuls l'accès à la base et le cadre des fonctions changent. */
const localAdapters = {
  name: "agora-local",
  setup(b) {
    // `./admin.js` from `functions/src`, and `../admin.js` from a folder under it (routines).
    b.onResolve({ filter: /(?:^|\/)admin\.js$/ }, (args) => (args.importer.startsWith(functionsSrc) && /^\.\.?\/admin\.js$/.test(args.path) ? { path: join(here, "server", "admin.ts") } : undefined));
    b.onResolve({ filter: /^(firebase-functions(\/.*)?|firebase-admin\/auth)$/ }, () => ({ path: join(here, "server", "functionsShim.ts") }));
  },
};

/** Noms affichés, au choix de qui construit : `HUMAN_NAME=Sam AGENT_NAME=Nova npm run desktop`. */
const names = { HUMAN_NAME: process.env.HUMAN_NAME ?? "", AGENT_NAME: process.env.AGENT_NAME ?? "" };

rmSync(out, { recursive: true, force: true });
await buildUi({ configFile: join(here, "vite.config.ts"), logLevel: "warn" });

const entries = { server: "server/index.ts", cli: "server/cli.ts", main: "desktop/main.ts", preload: "desktop/preload.ts", "preload-connect": "desktop/preload-connect.ts", "preload-terminal": "desktop/preload-terminal.ts" };
const result = await bundle({
  entryPoints: Object.fromEntries(Object.entries(entries).map(([name, file]) => [name, join(here, file)])),
  outdir: out,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  // Les messages à copier (src/data/connectGuides.ts) sont aussi utilisés par l'application.
  define: {
    "import.meta.env.VITE_LOCAL": '"true"',
    "import.meta.env.VITE_HUMAN_NAME": JSON.stringify(names.HUMAN_NAME),
    "import.meta.env.VITE_AGENT_NAME": JSON.stringify(names.AGENT_NAME),
    ...Object.fromEntries(Object.entries(names).filter(([, v]) => v).map(([k, v]) => [`process.env.${k}`, JSON.stringify(v)])),
  },
  nodePaths: [join(root, "node_modules"), join(root, "functions", "node_modules")],
  plugins: [localAdapters],
  metafile: true,
  logLevel: "warning",
});

// Garde-fou : la version locale ne doit embarquer aucun morceau de Firebase.
const leaked = Object.keys(result.metafile.inputs).filter((f) => /node_modules\/(@firebase|firebase|firebase-admin|firebase-functions|@google-cloud)\//.test(f));
if (leaked.length) throw new Error(`Firebase se retrouve dans la version locale :\n${leaked.slice(0, 5).join("\n")}`);

for (const file of ["settings.html", "settings.js", "connect.html", "connect.js", "terminal.html", "terminal.js"]) copyFileSync(join(here, "desktop", file), join(out, file));
copyFileSync(join(root, "tools", "launcher", "salon-launcher.mjs"), join(out, "launcher.mjs"));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "agora-agents", productName: "Agora Agents", version, main: "main.cjs" }, null, 2));
console.log("Application locale construite dans local/dist/app");
