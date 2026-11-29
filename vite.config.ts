import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // Les tests de functions/ utilisent node:test (npm --prefix functions test) : on ne les mélange pas.
  test: { include: ["src/**/*.test.ts"] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("firebase/firestore")) return "firebase-firestore";
          if (id.includes("firebase/auth")) return "firebase-auth";
          if (id.includes("firebase/functions")) return "firebase-functions";
          if (id.includes("firebase")) return "firebase-app";
          if (id.includes("react-dom") || id.includes("/react/")) return "react";
          return "vendor";
        },
      },
    },
  },
});
