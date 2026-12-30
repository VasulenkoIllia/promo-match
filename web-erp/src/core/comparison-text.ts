// The words of «Порівняння цін» that take more than a key: a price, why there is none, its difference from our purchase
// price, and the failures of the calls, from i18n comparisons. Pure.
import type { ApiFailure } from "./api";
import type { DailyPrice } from "./catalog-api";
import type { CollectedPrice, ComparisonOffer, GridNote, NoPrice, NoPrintPrice, PlacePrice, PricePart, Printing, RunPrice } from "./comparisons-api";
import { amountOf } from "./format";
import { reasonText } from "./prices-text";
import { amountText, defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

const STATUSES = [400, 403, 404, 409, 504] as const;
// As amountText shows a price: cents always, up to four places
const DIFFERENCE_DIGITS = { minimumFractionDigits: 2, maximumFractionDigits: 4, signDisplay: "exceptZero" } as const;
// Of the site's names of printing a reason lists: a T-shirt has over a dozen
const MAX_LISTED_PRINTS = 3;

export function comparisonErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(STATUSES, status)
    ? ({ t }) => t(`comparisons.errors.${status}`)
    : defaultStatusText(status)));
}

export function comparisonErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, comparisonErrorText);
}

// Of a change in one row, where 409 is not of the whole comparison: offerFull of a product put beside the row's own,
// rowTwice of its pairs turned on
export function rowErrorOf(error: unknown, conflict: "offerFull" | "rowTwice"): ErrorText {
  return errorTextFor(error, (failure) => (failure.kind === "status" && failure.status === 409
    ? statusErrorText(failure, () => ({ t }) => t(`comparisons.errors.${conflict}`)) : comparisonErrorText(failure)));
}

export function piecesText({ t, format }: Words, quantity: number): string {
  return t("comparisons.pieces", { formatted: format.number(quantity) });
}

export function quantitiesText({ format }: Words, quantities: number[]): string {
  return quantities.map((quantity) => format.number(quantity)).join(", ");
}

// A decimal of the server's, without the currency
function decimalText(words: Words, amount: string): string {
  const value = amountOf(amount);
  return value === null ? amount : amountText(words, value);
}

export function runPriceText(words: Words, { amount, currency, isLowest }: Pick<RunPrice, "amount" | "currency" | "isLowest">): string {
  const price = `${decimalText(words, amount)} ${currency}`;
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

// The site's names of printing that do not tell, and how many more there are: apart, as the names are the site's German
export function printNamesText({ t, format }: Words, prints: string[]): { names: string; more: string | null } {
  const rest = prints.length - MAX_LISTED_PRINTS;
  return { names: prints.slice(0, MAX_LISTED_PRINTS).join("; "), more: rest > 0 ? t("comparisons.morePrints", { rest: format.number(rest) }) : null };
}

export function noPrintPriceText(words: Words, reason: NoPrintPrice, printing: Printing): string {
  const { t } = words;
  const asked = printing === "none" ? "none" : "printed";
  switch (reason.kind) {
    case "not-collected":
      return t(`comparisons.notCollected.${asked}`);
    case "print-not-collected":
      return t(`comparisons.${reason.isLeftOut ? "printLeftOut" : "printNotCollected"}.${asked}`);
    case "print-unnamed":
      return t(reason.prints.length ? `comparisons.unnamedPrints.${printing}` : `comparisons.noPrintNames.${asked}`);
    case "print-absent":
      return t(`comparisons.printAbsent.${asked}`);
    case "quantity-not-collected":
      return t(reason.isAll ? "comparisons.collectedSteps" : "comparisons.nearestCollected", { quantities: quantitiesText(words, reason.quantities) });
    case "site-reason":
      return reasonText(words, reason.reason);
  }
}

// «787,50 EUR за 250 шт.»
export function runTotalText(words: Words, { total, currency }: Pick<CollectedPrice, "total" | "currency">, quantity: number): string {
  return words.t("comparisons.runTotal", { total: `${decimalText(words, total)} ${currency}`, pieces: piecesText(words, quantity) });
}

// name: null for a line of the site, which goes by the site's own name
export function partText(words: Words, { kind, amount }: PricePart): { name: string | null; amount: string } {
  return { name: kind === "other" ? null : words.t(`comparisons.parts.${kind}`), amount: decimalText(words, amount) };
}

// What a collected price holds beside its parts, and when it was collected
export function collectedNoteText({ t, format }: Words, price: GridNote & Pick<CollectedPrice, "isDeliveryIncluded">): string {
  return [
    price.isDeliveryIncluded ? t("comparisons.deliveryIncluded") : null,
    price.isVatIncluded ? t("comparisons.vatIncluded") : null,
    price.isComplete ? null : t("comparisons.incomplete"),
    price.isNarrow ? t("comparisons.narrow") : null,
    t("comparisons.collectedAt", { date: format.date(price.collectedAt, "date") }),
  ].filter((part) => part !== null).join(", ");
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
export function offerTermsText({ t }: Words, { priceTerms, isDeliveryIncluded }: Pick<ComparisonOffer, "priceTerms" | "isDeliveryIncluded">): string | null {
  const parts = [
    priceTerms ? t(`comparisons.terms.${priceTerms}`) : null,
    // The terms of all-in name the delivery themselves
    isDeliveryIncluded && priceTerms !== "all-in" ? t("comparisons.deliveryIncluded") : null,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(", ") : null;
}

// «35×80 мм», by which the sites' places of printing are told to be one
export function placeSizeText({ t, format }: Words, areaMm: number[] | null): string {
  if (areaMm === null) return t("comparisons.places.unsized");
  const size = areaMm.map((side) => format.number(side)).join("×");
  return t(areaMm.length > 1 ? "comparisons.places.size" : "comparisons.places.round", { size });
}

// Why a price by place may be not of the printing asked for; null: it is of that one
export function placeDoubtText({ t }: Words, { doubt }: PlacePrice, printing: Printing): string | null {
  if (!doubt) return null;
  if (doubt === "other") return t("comparisons.places.otherPrint");
  return t(`comparisons.unnamedPrints.${doubt === "unprinted" ? "none" : printing}`);
}

// The daily price on a competitor's card: «За штуку без ПДВ · з друком, підготовкою й доставкою · зібрано 30.12.2026»
export function dailyNoteText(words: Words, daily: DailyPrice, collectedAt: string | null): string {
  const { t, format } = words;
  return [
    t("catalog.daily.perPiece"), offerTermsText(words, daily),
    collectedAt ? t("catalog.matches.collectedAt", { date: format.date(collectedAt, "date") }) : null,
  ].filter((part) => part !== null).join(" · ");
}

// isOwnSteps: the price is of that quantity alone, not from it up
export function stepQuantityText({ t }: Words, quantity: number, isOwnSteps: boolean): string {
  return t(isOwnSteps ? "results.pieces" : "price.fromPieces", { count: quantity });
}
