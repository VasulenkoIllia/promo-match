// The words and the months of the costs page (pages/CostsPage.tsx), its strings in i18n costs, beside text.ts, whose
// rules they follow. Pure.
import type { ApiFailure } from "./api";
import type { AiAction, AiProvider } from "./costs-api";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";
import { isTimeZone } from "@/lib/time-zone";

// The actions the page names in words of its own (i18n costs.actions), every one of the type; one a newer server adds
// is shown as it is
const ACTIONS: Record<AiAction, true> = {
  search_reading: true, search_vectors: true, search_feature_check: true, catalog_vectors: true, competitor_translation: true,
  competitor_vectors: true,
};
// Names, the same in every language
const PROVIDER_NAMES: Record<AiProvider, string> = { claude: "Claude", gemini: "Gemini", voyage: "Voyage" };

// The months the page offers, this one first
export const MONTHS_SHOWN = 12;
// The server counts the months by Kyiv's calendar (src/suppliers/settings.ts, SCHEDULE_TIME_ZONE), wherever the admin
// is; a browser that does not know the new name knows the old one
const COSTS_TIME_ZONE = "Europe/Kyiv";
const COSTS_TIME_ZONE_OLD = "Europe/Kiev";
const MIDDLE_DAY = 15;
const MIDDLE_HOUR_UTC = 12;

export function actionName({ t }: Words, action: AiAction): string {
  return Object.hasOwn(ACTIONS, action) ? t(`costs.actions.${action}`) : action;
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
  // Only reads Kyiv's year and month as numbers: no text of it is shown
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "numeric" }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return Array.from({ length: count }, (_, back) => {
    const middle = new Date(Date.UTC(year, month - 1 - back, MIDDLE_DAY, MIDDLE_HOUR_UTC));
    const value = `${middle.getUTCFullYear()}-${String(middle.getUTCMonth() + 1).padStart(2, "0")}`;
    return { value, middle };
  });
}

// The statuses the page names in words of its own (i18n costs.errors)
const COSTS_STATUSES = [403] as const;

export function costsErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(COSTS_STATUSES, status)
    ? ({ t }) => t(`costs.errors.${status}`)
    : defaultStatusText(status)));
}
