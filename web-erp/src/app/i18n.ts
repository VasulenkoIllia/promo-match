import type { i18n } from "i18next";
import { uk } from "@/i18n/uk";
import { formatNumber } from "@/lib/format";
import { createI18n, LOCALES, toLanguage, type Language } from "@/lib/i18n";

export const APP_NAMESPACE = "app";

// The kit's i18n with the screen's strings: Ukrainian in the bundle, every other language a chunk loaded when picked
export function createAppI18n(language: Language): i18n {
  const instance = createI18n({
    language,
    resources: {
      uk: { [APP_NAMESPACE]: uk },
      en: () => import("@/i18n/en").then((module) => ({ [APP_NAMESPACE]: module.en })),
    },
    defaultNamespace: APP_NAMESPACE,
  });
  // A number in a string ({{count, number}}) by the kit's own rule, in the locale of the language shown: the same
  // grouping and decimal mark as useFormat() gives the rest of the screen. Without the options of the t() call: they are
  // its variables (count, model, unit...), which would only grow the kit's formatter cache or break Intl. A language
  // whose strings did not load is shown in Ukrainian, so its numbers are too.
  const formatter = instance.services.formatter;
  if (!formatter) throw new Error("i18next has no formatter for {{x, number}}");
  formatter.add("number", (value: number, lng: string | undefined) => {
    const shown = lng && instance.hasResourceBundle(lng, APP_NAMESPACE) ? lng : instance.resolvedLanguage;
    return formatNumber(value, LOCALES[toLanguage(shown)]);
  });
  return instance;
}
