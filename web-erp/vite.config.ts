import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// The screen on the erp-ui kit (docs/decisions.md, stage 6), served on / by the server (src/app.ts) from dist/web-erp
export default defineConfig(({ mode }) => {
  const apiPort = loadEnv(mode, repoRoot, "").PORT || "3000";
  const api = `http://127.0.0.1:${apiPort}`;
  return {
    base: "/",
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    // No asset inlined as data:, the production CSP (docker-compose.yml) allows fonts only from the app itself, and the
    // kit's small Geist subsets would otherwise go into the CSS as data: URLs and be blocked
    build: { outDir: "../dist/web-erp", emptyOutDir: true, assetsInlineLimit: 0 },
    server: { port: 5174, strictPort: true, proxy: { "/api": api, "/health": api } },
  };
});
