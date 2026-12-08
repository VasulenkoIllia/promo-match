import "i18next";

import type { uk } from "./uk";

// Typed keys of the project's t(): its namespace "app" by default (app/i18n.ts). The kit's own strings come through
// useErpUiT, which has types of its own.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "app";
    resources: { app: typeof uk };
  }
}
