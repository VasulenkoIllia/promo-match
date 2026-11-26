import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The new screen on the erp-ui kit (docs/decisions.md, stage 6). The old one stays on /, so this one lives under /new/:
// assets, fonts and the kit's chunks go from that path, and the server (src/app.ts) serves it there from dist/web-erp.
// Pure modules of the old screen (its API calls and words) are shared through @web until the old screen goes.
export default defineConfig(({ mode }) => {
  const apiPort = loadEnv(mode, repoRoot, "").PORT || "3000";
  const api = `http://127.0.0.1:${apiPort}`;
  return {
    base: "/new/",
    plugins: [react(), tailwindcss()],
    resolve: {
      // The shared modules of web/ resolve React from the root's node_modules: one copy, whatever the two manifests say
      dedupe: ["react", "react-dom"],
      alias: {
        "@web": fileURLToPath(new URL("../web/src", import.meta.url)),
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    // No asset inlined as data:, the production CSP (docker-compose.yml) allows fonts only from the app itself, and the
    // kit's small Geist subsets would otherwise go into the CSS as data: URLs and be blocked
    build: { outDir: "../dist/web-erp", emptyOutDir: true, assetsInlineLimit: 0 },
    server: { port: 5174, strictPort: true, proxy: { "/api": api, "/health": api } },
  };
});
