// The words of a language for the tests of the pure text modules: the app's own i18n (app/i18n.ts) and the kit's
// formatters in the locale of that language, as useWords() gives them on the screen
import { APP_NAMESPACE, createAppI18n } from "@/app/i18n";
import { formatDate, formatNumber } from "@/lib/format-core";
import { LOCALES, whenI18nReady, type Language } from "@/lib/i18n";
import type { Words } from "./words";

export async function wordsIn(language: Language, timeZone = "Europe/Kyiv"): Promise<Words> {
  const i18n = createAppI18n(language);
  await whenI18nReady(i18n);
  const locale = LOCALES[language];
  return {
    t: i18n.getFixedT(language, APP_NAMESPACE),
    format: {
      locale,
      number: (value, options) => formatNumber(value, locale, options),
      date: (value, style, options) => formatDate(value, style, locale, { timeZone, ...options }),
    },
  };
}
