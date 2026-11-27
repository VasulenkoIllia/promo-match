import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "src/**/*.test.ts", "scripts/**/*.test.ts", "web-erp/src/app/**/*.test.ts", "web-erp/src/core/**/*.test.ts",
    ],
    environment: "node",
  },
  // The screen's own alias (web-erp/vite.config.ts) for its pure modules under test
  resolve: { alias: { "@": fileURLToPath(new URL("web-erp/src", import.meta.url)) } },
});
