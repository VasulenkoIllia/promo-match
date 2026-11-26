import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts", "web/src/**/*.test.ts", "web-erp/src/app/**/*.test.ts"],
    environment: "node",
  },
  // The new screen's pure modules share the old screen's API calls through @web (web-erp/vite.config.ts)
  resolve: { alias: { "@web": fileURLToPath(new URL("web/src", import.meta.url)) } },
});
