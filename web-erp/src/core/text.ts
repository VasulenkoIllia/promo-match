// The search's words that take more than a key: prices, parse notes and the errors of the API calls, put together
// from the strings of i18n (src/i18n/<language>/*.json) in the interface's language. Pure: the words of the moment come in
// (core/words.ts), nothing here is Ukrainian or English of its own.
import {
  ApiError, type ApiFailure, type ConditionKey, type ConfidenceLevel, type FeatureCheck, type LinkType, type OfferKind,
  type OwnProduct, type Price, type PriceRange,
} from "./api";
import { amountOf, type CardMatch, type PriceSpan, priceSpans } from "./format";
import { onlinePriceOf, type StepSpan } from "./quantity-price";
import { dayText, type Message, type Words } from "./words";

// The colour groups of the query parse (src/search/query-parse-contract.ts, COLOR_GROUPS), in its order
export const COLOR_GROUPS = [
  "black", "white", "grey", "blue", "green", "red", "brown", "orange", "pink", "purple", "yellow", "silver", "gold", "mix",
] as const;

// The codes of the shared list of materials (src/suppliers/materials.ts); a code a newer server adds is shown as it is
const MATERIALS = [
  "plastic", "tritan", "acrylic", "wheat-straw", "pet", "metal", "steel", "stainless-steel", "aluminium", "glass", "ceramic",
  "porcelain", "wood", "bamboo", "textile", "cotton", "polyester", "nylon", "canvas", "jute", "felt", "nonwoven", "fleece",
  "paper", "cardboard", "leather", "pu-leather", "rubber", "silicone", "cork", "stone",
] as const;

// The reasons of ParseFailure (api.ts); a reason a newer server adds is shown as it is
const PARSE_FAILURES = [
  "not-configured", "budget-spent", "timed-out", "rejected", "provider-failed", "refused", "bad-answer",
] as const;

const SECONDS_IN_MS = 1000;
// A price as the catalogues give it: cents always, up to four places when a supplier has them
const AMOUNT_DIGITS = { minimumFractionDigits: 2, maximumFractionDigits: 4 } as const;

export function amountText({ format }: Words, value: number): string {
  return format.number(value, AMOUNT_DIGITS);
}

// From how many pieces a price holds, said only above 1: most suppliers' prices hold from a piece, some (Macma, Easy
// Gifts) from their first lot
function fromPiecesText({ t }: Words, min: number, max: number): string | null {
  if (max <= 1) return null;
  return min === max ? t("price.fromPieces", { count: min }) : t("price.fromPiecesRange", { min, max });
}

// With a run size (core/quantity-price.ts) the prices are its own, and only a supplier's minimum above it is said: a
// first step from more pieces. No model mixes first steps (2026-12-07), so the minimum is one number as a rule.
function piecesText(words: Words, min: number, max: number, quantity: number | undefined): string | null {
  if (quantity === undefined) return fromPiecesText(words, min, max);
  if (max <= quantity) return null;
  if (min <= quantity) return words.t("price.partlyMin", { max });
  return min === max ? words.t("price.min", { count: min }) : words.t("price.minRange", { min, max });
}

function joined(parts: (string | null)[]): string {
  return parts.filter(Boolean).join(", ");
}

// A variant's price as the API gives it: numeric(12,4) as text, shown as it is when it is not a number
export function priceText(
  words: Words, price: { amount: string; currency: string; minQuantity: number }, quantity?: number,
): string {
  const value = amountOf(price.amount);
  const amount = `${value === null ? price.amount : amountText(words, value)} ${price.currency}`;
  return joined([amount, piecesText(words, price.minQuantity, price.minQuantity, quantity)]);
}

// The second line under a competitor's price: what the same pieces cost ordered online, without the quantity the line
// above says; null where the site gives no such discount
export function onlinePriceText(words: Words, price: Pick<Price, "currency" | "online"> | null): string | null {
  if (!price?.online) return null;
  const { percent, amount } = price.online;
  const value = amountOf(amount);
  return words.t("price.online", { price: `${value === null ? amount : amountText(words, value)} ${price.currency}`, percent });
}

// The same of the prices of a model's variants, one span per currency; the percent is their source's, one for all
export function onlineSpansText(words: Words, prices: (Price | null)[]): string | null {
  const percent = prices.find((price) => price?.online)?.online?.percent;
  if (percent === undefined) return null;
  const spans = priceSpans(prices.map((price) => onlinePriceOf({ price })));
  return words.t("price.online", { price: spans.map((span) => spanText(words, span)).join("; "), percent });
}

function spanText(words: Words, { min, max, currency }: Pick<PriceSpan, "min" | "max" | "currency">): string {
  return min === max
    ? `${amountText(words, min)} ${currency}`
    : words.t("price.span", { min: amountText(words, min), max: amountText(words, max), currency });
}

export function priceSpanText(words: Words, span: PriceSpan, runQuantity?: number): string {
  return joined([spanText(words, span), piecesText(words, span.quantity.min, span.quantity.max, runQuantity)]);
}

export function suggestedPriceText(words: Words, { min, max, currency }: PriceRange): string {
  const { t } = words;
  const range = min !== null && max !== null
    ? t("parse.price.fromTo", { min: amountText(words, min), max: amountText(words, max) })
    : max !== null ? t("parse.price.to", { max: amountText(words, max) })
      // The server sends no price with neither end (src/search/query-parse-contract.ts, priceOf)
      : min !== null ? t("parse.price.from", { min: amountText(words, min) }) : "";
  return range && currency ? `${range} ${currency}` : range;
}

export function colorName({ t }: Words, group: string): string {
  return isOneOf(COLOR_GROUPS, group) ? t(`colors.${group}`) : group;
}

export function materialName({ t }: Words, code: string): string {
  return isOneOf(MATERIALS, code) ? t(`materials.${code}`) : code;
}

export function parseFailureText({ t }: Words, reason: string): string {
  return isOneOf(PARSE_FAILURES, reason) ? t(`parse.failures.${reason}`) : reason;
}

// Claude's feature checks of a search in one line: the products of the query checked in one sum (each its first models),
// and why one was not checked; null when nothing was
export function featureCheckText(words: Words, checks: FeatureCheck[]): string | null {
  const sentences: string[] = [];
  const done = checks.filter((check) => check.status === "ok");
  if (done.length) {
    const sum = (key: "checked" | "fits" | "against") => done.reduce((total, check) => total + check[key], 0);
    sentences.push(words.t("parse.featuresChecked", { count: sum("fits"), checked: sum("checked"), against: sum("against") }));
  }
  const failed = checks.find((check) => check.status === "unavailable");
  if (failed) sentences.push(words.t("parse.featuresUnavailable", { reason: parseFailureText(words, failed.reason) }));
  return sentences.length ? sentences.join(" ") : null;
}

export function linkTypeName({ t }: Words, type: LinkType): string {
  return t(`ownLink.types.${type}`);
}

// An own product in the pickers: its name, its code, and how the model is already linked to it
export function ownOptionText(words: Words, { name, code }: OwnProduct, linkedAs: LinkType | undefined): string {
  return joined([
    code ? words.t("ownLink.optionCode", { name, code }) : name,
    linkedAs ? words.t("ownLink.already", { type: linkTypeName(words, linkedAs).toLowerCase() }) : null,
  ]);
}

export function ownLinkedText(words: Words, type: LinkType, name: string): string {
  return words.t("ownLink.linked", { type: linkTypeName(words, type), name });
}

// «Додатково» with how many of its filters are set and whether one is wrong
export function moreFiltersText({ t }: Words, count: number, hasError: boolean): string {
  if (!count) return t("filters.more");
  return hasError ? t("filters.moreSetError", { count }) : t("filters.moreSet", { count });
}

export function resultsSummaryText(words: Words, count: number, tookMs: number): string {
  const seconds = words.format.number(tookMs / SECONDS_IN_MS, { maximumFractionDigits: 1 });
  return words.t("results.summary", { count, seconds });
}

export function confidenceText({ t }: Words, percent: number, level: ConfidenceLevel): string {
  return t("results.confidence", { percent, level: t(`results.confidenceLevels.${level}`) });
}

export function matchedCodeText({ t }: Words, code: string, color: string | null, models: number | null): string {
  return joined([
    t("results.matchedCode", { code }),
    color ? t("results.matchedColor", { color }) : null,
    models !== null && models > 1 ? t("results.matchedProducts", { count: models }) : null,
  ]);
}

export function conditionText({ t }: Words, key: ConditionKey, value: CardMatch): string {
  return t("results.condition", { name: t(`results.conditionNames.${key}`), value: t(`results.matches.${value}`) });
}

// A step of the price: «від 250 шт. 1,29», the variants' span with a hyphen
export function priceStepText(words: Words, { minQuantity, min, max }: StepSpan): string {
  const price = min === max ? amountText(words, min) : `${amountText(words, min)}-${amountText(words, max)}`;
  return words.t("results.priceStep", { pieces: minQuantity, price });
}

export function offerName({ t }: Words, kind: OfferKind): string {
  return t(`results.offerNames.${kind}`);
}

export function offerText(words: Words, kind: OfferKind, isPartial: boolean): string {
  const name = offerName(words, kind);
  return isPartial ? words.t("results.offerPartial", { name }) : name;
}

export function stockText({ t }: Words, count: number, isPartial: boolean): string {
  return isPartial ? t("results.stockPartial", { count }) : t("results.stock", { count });
}

// When a variant's next delivery comes and how many pieces it brings, each when known
export function arrivalText(words: Words, date: string | null, quantity: number | null): string {
  return joined([date ? dayText(words, date) : null, quantity === null ? null : words.t("results.pieces", { count: quantity })]);
}

export interface ErrorText {
  // Put together when shown: an error kept in state follows a language picked after it (core/words.ts)
  message: Message;
  // The server's own words, in English, for whoever reads the log
  detail: string | null;
}

// The server said nothing: a hint for whoever runs it locally would only puzzle a manager
const UNREACHABLE: ErrorText = { message: ({ t }) => t("errors.unreachable"), detail: null };

export function defaultStatusText(status: number): Message {
  return ({ t }) => t("errors.status", { status });
}

// The statuses the search names in words of its own (i18n errors.search); any other is the server's error by number
const SEARCH_STATUSES = [400, 403, 413, 422, 429, 502, 503, 504] as const;
const OWN_PRODUCT_STATUSES = [400, 403, 404, 409, 504] as const;

export function isOneOf<T extends string | number>(known: readonly T[], value: string | number): value is T {
  return (known as readonly (string | number)[]).includes(value);
}

export function searchErrorText(failure: ApiFailure): ErrorText {
  switch (failure.kind) {
    case "network":
      return UNREACHABLE;
    case "limited": {
      const seconds = failure.retryAfterSeconds;
      return { message: ({ t }) => t("errors.limited", { seconds }), detail: null };
    }
    case "timeout":
      return { message: ({ t }) => t("errors.timeout"), detail: null };
    case "bad-answer":
      return { message: ({ t }) => t("errors.badAnswer"), detail: null };
    case "status":
      // The server answers every error with { error }; a 5xx without it is the dev proxy's, with the API down
      if (failure.detail === null && failure.status >= 500) return UNREACHABLE;
      return { message: statusText(failure.status), detail: failure.detail };
  }
}

function statusText(status: number): Message {
  if (!isOneOf(SEARCH_STATUSES, status)) return defaultStatusText(status);
  return ({ t }) => t(`errors.search.${status}`);
}

// The failures that do not depend on the request read the same as the search's; the rest in the page's own words
export function statusErrorText(failure: ApiFailure, words: (status: number) => Message): ErrorText {
  if (failure.kind !== "status" || (failure.detail === null && failure.status >= 500)) return searchErrorText(failure);
  return { message: words(failure.status), detail: failure.detail };
}

// The statuses of the own products whose words name the whole reason: the server's English line would only repeat it
const SAID_WHOLE: readonly number[] = [404, 409, 504];

export function ownProductErrorText(failure: ApiFailure): ErrorText {
  const text = statusErrorText(failure, (status) => (isOneOf(OWN_PRODUCT_STATUSES, status)
    ? ({ t }) => t(`errors.own.${status}`)
    : defaultStatusText(status)));
  return failure.kind === "status" && SAID_WHOLE.includes(failure.status) ? { ...text, detail: null } : text;
}

// A failure of the API in the given words; anything else is the page's own bug, for the console
export function errorTextFor(error: unknown, words: (failure: ApiFailure) => ErrorText): ErrorText {
  if (error instanceof ApiError) return words(error.failure);
  console.error(error);
  return { message: ({ t }) => t("errors.browser"), detail: null };
}

// A failure of a call of the own products API (the forms that make, link and unlink them show it)
export function ownProductErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, ownProductErrorText);
}
