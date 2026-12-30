// The words of the catalogue (pages/CatalogPage.tsx) that take more than a key: the print techniques' names and the
// failures of its calls, as text.ts and suppliers-text.ts have theirs, from i18n catalog. Pure.
import type { ApiFailure } from "./api";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

// The shared list of src/suppliers/printing.ts; a code beyond it is shown as it is
const PRINTS = [
  "laser", "embroidery", "pad", "screen", "transfer", "sublimation", "digital", "embossing", "doming", "wrap", "unconfirmed",
] as const;
// The statuses the catalogue names in words of its own (i18n catalog.errors)
const CATALOG_STATUSES = [400, 429, 504] as const;
const PAIR_STATUSES = [404, 409] as const;

export function printNames(words: Words, codes: string[]): string {
  return codes.map((code) => (isOneOf(PRINTS, code) ? words.t(`catalog.prints.${code}`) : code)).join(", ");
}

export function catalogErrorText(failure: ApiFailure): ErrorText {
  // The search's words for a limit name searches: a page of the catalogue is not one
  if (failure.kind === "limited") {
    const seconds = failure.retryAfterSeconds;
    return { message: ({ t }) => t("catalog.errors.limited", { seconds }), detail: null };
  }
  return statusErrorText(failure, (status) => (isOneOf(CATALOG_STATUSES, status)
    ? ({ t }) => t(`catalog.errors.${status}`)
    : defaultStatusText(status)));
}

export function catalogModelErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (status === 404 ? ({ t }) => t("catalog.errors.modelGone") : defaultStatusText(status)));
}

// Of a pair put or taken off by hand
export function pairErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(PAIR_STATUSES, status)
    ? ({ t }) => t(`catalog.errors.pair.${status}`)
    : defaultStatusText(status)));
}
