import "i18next";

import type uk from "./uk.json";

// Typed keys of the project's t(): its namespace "app" by default (src/main.tsx). The kit's own strings come through
// useErpUiT, which has types of its own.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "app";
    resources: { app: typeof uk };
  }
}
