// The words of «Порівняння цін» that take more than a key: a price, why there is none, its difference from our purchase
// price, and the failures of the calls, from i18n comparisons. Pure.
import type { ApiFailure } from "./api";
import type { ComparisonOffer, NoPrice, RunPrice } from "./comparisons-api";
import { amountOf } from "./format";
import { amountText, defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

const STATUSES = [400, 403, 404, 409, 504] as const;
// As amountText shows a price: cents always, up to four places
const DIFFERENCE_DIGITS = { minimumFractionDigits: 2, maximumFractionDigits: 4, signDisplay: "exceptZero" } as const;

export function comparisonErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(STATUSES, status)
    ? ({ t }) => t(`comparisons.errors.${status}`)
    : defaultStatusText(status)));
}

export function comparisonErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, comparisonErrorText);
}

export function piecesText({ t, format }: Words, quantity: number): string {
  return t("comparisons.pieces", { formatted: format.number(quantity) });
}

export function quantitiesText({ format }: Words, quantities: number[]): string {
  return quantities.map((quantity) => format.number(quantity)).join(", ");
}

export function runPriceText(words: Words, { amount, currency, isLowest }: RunPrice): string {
  const value = amountOf(amount);
  const price = `${value === null ? amount : amountText(words, value)} ${currency}`;
  return isLowest ? words.t("comparisons.lowest", { price }) : price;
}

export function noPriceText(words: Words, reason: NoPrice): string {
  const { t, format } = words;
  switch (reason.kind) {
    case "no-price":
      return t("comparisons.noPrice");
    case "minimum":
      return t("comparisons.minimum", { formatted: format.number(reason.quantity) });
    case "maximum":
      return t("comparisons.maximum", { formatted: format.number(reason.quantity) });
    case "increment":
      return t("comparisons.increment", { minimum: format.number(reason.minimum), increment: format.number(reason.increment) });
    case "own-steps":
      return t(reason.isAll ? "comparisons.ownSteps" : "comparisons.nearestSteps", { quantities: quantitiesText(words, reason.quantities) });
  }
}

// «+0,43 EUR (+53%) до закупівлі»; null: the price holds more than the goods
export function differenceText({ t, format }: Words, { difference, currency }: RunPrice): string | null {
  if (!difference) return null;
  const value = amountOf(difference.amount);
  return t("comparisons.difference", {
    amount: `${value === null ? difference.amount : format.number(value, DIFFERENCE_DIGITS)} ${currency}`,
    percent: format.number(difference.percent, { signDisplay: "exceptZero" }),
  });
}

// What a competitor's price holds, short: the whole of it is in its card
export function offerTermsText({ t }: Words, { priceTerms, isDeliveryIncluded }: ComparisonOffer): string | null {
  const parts = [
    priceTerms ? t(`comparisons.terms.${priceTerms}`) : null,
    // The terms of all-in name the delivery themselves
    isDeliveryIncluded && priceTerms !== "all-in" ? t("comparisons.deliveryIncluded") : null,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(", ") : null;
}
