import { CSPProvider } from "@base-ui/react/csp-provider";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { config as zodConfig } from "zod/v4/core";
import { App } from "@/app/App";
import { keepStartLink, linkAtAddress } from "@/app/start-link";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import uk from "@/i18n/uk.json";
import { getAppearance, initAppearance, syncLanguage } from "@/lib/appearance";
import { createI18n, whenI18nReady } from "@/lib/i18n";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing in index.html");

// The kit's schemas (zod) would probe for eval on first use: the production CSP refuses it and logs a violation on
// every page with a table. Without the probe zod parses the same way, only without compiled checks.
zodConfig({ jitless: true });

// The token of a one-time link leaves the address before anything renders or loads (src/app/start-link.ts)
const startLink = linkAtAddress(import.meta.env.BASE_URL.replace(/\/$/, ""), window.location.pathname, window.location.hash);
if (startLink) {
  keepStartLink(startLink);
  window.history.replaceState(null, "", window.location.pathname);
}

// The project's strings are Ukrainian only (docs/decisions.md): with English picked in the user menu the kit's own words
// turn English and the project's stay Ukrainian, its fallback
initAppearance();
const i18n = createI18n({ language: getAppearance().language, resources: { uk: { app: uk } }, defaultNamespace: "app" });
syncLanguage(i18n);

// A fault above the pages' own boundaries (the shell, the gate) gets the kit's page, not a blank one or the router's.
// Base UI renders no <style> of its own: the production CSP refuses inline styles, its one rule is in index.css.
const render = () => {
  createRoot(root).render(
    <StrictMode>
      <CSPProvider disableStyleElements>
        <ErrorBoundary headingLevel={1}>
          <App />
        </ErrorBoundary>
      </CSPProvider>
    </StrictMode>,
  );
};

// Strings that did not load leave their keys on screen, still better than no screen
void whenI18nReady(i18n).then(render, (error: unknown) => {
  console.error(error);
  render();
});
