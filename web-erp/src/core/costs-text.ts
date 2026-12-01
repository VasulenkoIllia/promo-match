// The words and the months of the «Витрати» page (pages/CostsPage.tsx; its other words are in i18n/uk.json), kept
// beside text.ts, whose rules they follow. Pure.
import type { ApiFailure } from "./api";
import type { AiAction, AiProvider } from "./costs-api";
import type { ErrorText } from "./text";
import { isTimeZone } from "@/lib/time-zone";
import { defaultStatusText, statusErrorText } from "./users-text";

const ACTION_NAMES: Record<AiAction, string> = {
  search_reading: "Пошук: читання тексту",
  search_vectors: "Пошук: вектори фото й тексту",
  search_feature_check: "Пошук: перевірка ознак",
  catalog_vectors: "Вектори нових товарів постачальників",
  competitor_translation: "Переклад текстів конкурентів",
  competitor_vectors: "Вектори товарів конкурентів",
};
const PROVIDER_NAMES: Record<AiProvider, string> = { claude: "Claude", gemini: "Gemini", voyage: "Voyage" };

// The months the page offers, this one first
export const MONTHS_SHOWN = 12;
// The server counts the months by Kyiv's calendar (src/suppliers/settings.ts, SCHEDULE_TIME_ZONE), wherever the admin
// is; a browser that does not know the new name knows the old one
const COSTS_TIME_ZONE = "Europe/Kyiv";
const COSTS_TIME_ZONE_OLD = "Europe/Kiev";
const MIDDLE_DAY = 15;
const MIDDLE_HOUR_UTC = 12;

export function actionName(action: AiAction): string {
  return ACTION_NAMES[action] ?? action;
}

export function providerName(provider: AiProvider): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

export interface CostMonth {
  // "2026-12": the picker's value and the API's month
  value: string;
  // Its middle, the same month in every time zone: what its name is formatted from
  middle: Date;
}

// This month of Kyiv and the ones before it
export function costMonths(now: Date, count = MONTHS_SHOWN): CostMonth[] {
  const timeZone = isTimeZone(COSTS_TIME_ZONE) ? COSTS_TIME_ZONE : COSTS_TIME_ZONE_OLD;
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "numeric" }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return Array.from({ length: count }, (_, back) => {
    const middle = new Date(Date.UTC(year, month - 1 - back, MIDDLE_DAY, MIDDLE_HOUR_UTC));
    const value = `${middle.getUTCFullYear()}-${String(middle.getUTCMonth() + 1).padStart(2, "0")}`;
    return { value, middle };
  });
}

export function costsErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (status === 403
    ? "Цей розділ лише для адміністратора. Оновіть сторінку."
    : defaultStatusText(status)));
}
