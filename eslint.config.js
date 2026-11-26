import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

// The erp-ui kit's files in the new screen's package: the kit's own linter checks them, and `erp-ui-kit.mjs check`
// (pnpm run lint) stops any change to them, a reformat included
const KIT_FILES = [
  "web-erp/src/components/",
  "web-erp/src/hooks/",
  "web-erp/src/lib/",
  "web-erp/scripts/",
  "web-erp/docs/",
  "web-erp/.claude/",
];

export default defineConfig(
  { ignores: ["dist/", "coverage/", "design/", "brief/", "src/generated/", ...KIT_FILES] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  // web-erp/tsconfig.json holds src only, as the kit's template does: its Vite config is linted without types
  { files: ["**/*.js", "web-erp/vite.config.ts"], extends: [tseslint.configs.disableTypeChecked] },
  {
    files: ["web/**/*.{ts,tsx}", "web-erp/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
);
