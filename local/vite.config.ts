import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Interface de la version locale : le même code, avec les modules Firebase remplacés par ceux de `local/client`. */
export default defineConfig({
  root: here(".."),
  // Dossier sans fichier .env : aucune valeur du projet hébergé ne peut se glisser dans l'application.
  envDir: here("./client"),
  define: {
    "import.meta.env.VITE_USE_FIRESTORE": JSON.stringify("true"),
    "import.meta.env.VITE_LOCAL": JSON.stringify("true"),
    "import.meta.env.VITE_HUMAN_NAME": JSON.stringify(process.env.HUMAN_NAME ?? ""),
    "import.meta.env.VITE_AGENT_NAME": JSON.stringify(process.env.AGENT_NAME ?? ""),
  },
  resolve: {
    alias: [
      { find: /^firebase\/firestore$/, replacement: here("./client/firestore.ts") },
      { find: /^firebase\/functions$/, replacement: here("./client/functions.ts") },
      { find: /^firebase\/auth$/, replacement: here("./client/auth.ts") },
      { find: /^(\.\.?\/)+firebase$/, replacement: here("./client/app.ts") },
    ],
  },
  plugins: [
    react(),
    {
      name: "agora-local-html",
      transformIndexHtml: {
        order: "pre",
        handler: (html: string) => html.replace(/\s*<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>/g, "").replace("/src/main.tsx", "/local/client/entry.ts"),
      },
    },
  ],
  build: { outDir: here("./dist/app/ui"), emptyOutDir: true },
});
