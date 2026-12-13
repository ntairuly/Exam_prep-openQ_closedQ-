import { resolve } from "node:path";
import { defineConfig } from "vite";
export default defineConfig({
  root: "frontend",
  build: { outDir: "../dist", emptyOutDir: true },
  server: {
    fs: {
      strict: true,
      allow: [resolve("frontend"), resolve("shared"), resolve("node_modules")],
    },
    allowedHosts: process.env.CODESPACE_NAME
      ? [
          `${process.env.CODESPACE_NAME}-3000.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || "app.github.dev"}`,
        ]
      : [],
  },
});
