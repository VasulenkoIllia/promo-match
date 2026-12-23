// The words of a competitor's prices on request (catalog/CollectedPrices.tsx): how far a collection is, what it was
// asked for, why a cell or a whole collection has no price. Pure, from i18n catalog.prices.
import { formatPrice } from "@/lib/format-core";
import type { ApiFailure } from "./api";
import type { QuantityIssue } from "./price-choice";
import { MAX_QUANTITIES } from "./price-choice";
import type { AskedScope, CollectedPrices, PriceForm, PriceOrder, ProductPrices } from "./prices-api";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

// The reasons and codes of the collection service this screen names; one of a newer service gets the general words
const REASONS = [
  "not_at_quantity", "not_offered", "below_minimum", "above_maximum", "on_request", "ambiguous", "failed",
] as const;
const FAILURES = [
  "product_gone", "product_unreadable", "site_refused", "run_failed", "source_disabled", "item_not_found",
  "too_many_active_targets", "timed_out", "unauthorized",
] as const;
// The reason of a cell the service could not read
const UNREAD = "failed" satisfies (typeof REASONS)[number];
// Until the collection says it is over
const LAST_PERCENT = 99;
const BAD_REQUEST = 400;

export function quantityText({ t, format }: Words, quantity: number): string {
  return t("catalog.prices.form.pieces", { formatted: format.number(quantity) });
}

export function reasonText({ t }: Words, reason: string): string {
  return isOneOf(REASONS, reason) ? t(`catalog.prices.reasons.${reason}`) : t("catalog.prices.noPrice");
}

export function priceFailureText({ t }: Words, code: string): string {
  return t(`catalog.prices.failures.${isOneOf(FAILURES, code) ? code : "other"}`);
}

// With its date: it stays on the card until a later collection brings prices
export function failureText(words: Words, { code, finishedAt }: NonNullable<ProductPrices["failure"]>): string {
  const { t, format } = words;
  return t("catalog.prices.failedAt", { date: format.date(finishedAt, "dateTime"), reason: priceFailureText(words, code) });
}

export function quantityIssueText({ t, format }: Words, issue: QuantityIssue, form: PriceForm): string {
  if (issue === "belowMin") return t("catalog.prices.form.issues.belowMin", { min: format.number(form.minQuantity ?? 1) });
  if (issue === "tooMany") return t("catalog.prices.form.issues.tooMany", { max: MAX_QUANTITIES });
  return t(`catalog.prices.form.issues.${issue}`);
}

// The decimal of the site to the cent, never through a float
export function siteAmountText({ format }: Words, amount: string, currency: string): string {
  return formatPrice(amount, currency, format.locale);
}

function scopeText({ t, format }: Words, { quantities, isSiteQuantities }: AskedScope, prints: string[]): string {
  const listed = quantities.map((each) => format.number(each)).join(", ");
  const quantityPart = !isSiteQuantities ? t("catalog.prices.scope.quantities", { count: quantities.length, quantities: listed })
    : listed ? t("catalog.prices.scope.allQuantitiesAnd", { quantities: listed }) : t("catalog.prices.scope.allQuantities");
  return [
    quantityPart, prints.length ? t("catalog.prices.scope.prints", { prints: prints.join(", ") }) : t("catalog.prices.scope.allPrints"),
  ].join("; ");
}

export const askedText = (words: Words, asked: AskedScope): string => scopeText(words, asked, asked.printOptions);

export function collectedText(words: Words, { collectedAt, scope }: CollectedPrices): string {
  const text = scopeText(words, { ...scope, printOptions: scope.variants }, scope.variants);
  return words.t("catalog.prices.collectedAt", { date: words.format.date(collectedAt, "dateTime"), scope: text });
}

// null: a complete collection. One can be incomplete with no cell failed: the service prices the page once more at the
// end, and that may be no cell of the table (site trial 2026-12-23, an order of the user's own quantity)
export function incompleteText({ t }: Words, { isComplete, table }: Pick<CollectedPrices, "isComplete" | "table">): string | null {
  if (isComplete) return null;
  const hasUnread = table.rows.some(({ cells }) => cells.some((cell) => cell !== null && "reason" in cell && cell.reason === UNREAD));
  return t(hasUnread ? "catalog.prices.incomplete" : "catalog.prices.unconfirmed");
}

// null: nothing to measure by yet
export function progressPercent({ done, expected }: Pick<PriceOrder, "done" | "expected">): number | null {
  return expected > 0 ? Math.min(LAST_PERCENT, Math.floor((done / expected) * 100)) : null;
}

function waitingText({ t, format }: Words, { reason, resumeAfter }: NonNullable<PriceOrder["waiting"]>): string {
  if (reason === "queue" || reason === "worker") return t(`catalog.prices.progress.${reason}`);
  if (reason !== "cooldown") return t("catalog.prices.progress.queued");
  return resumeAfter ? t("catalog.prices.progress.cooldownUntil", { time: format.date(resumeAfter, "time") })
    : t("catalog.prices.progress.cooldown");
}

function stepText(words: Words, order: PriceOrder): string {
  const { t, format } = words;
  if (order.phase === "sending" || order.phase === "silent") return t(`catalog.prices.progress.${order.phase}`);
  if (order.waiting) return waitingText(words, order.waiting);
  if (order.phase === "queued") return t("catalog.prices.progress.queued");
  if (!order.expected) return t("catalog.prices.progress.starting");
  return t(order.isExpectedFinal ? "catalog.prices.progress.exact" : "catalog.prices.progress.about", {
    count: order.expected, done: format.number(order.done), expected: format.number(order.expected),
  });
}

export function progressText(words: Words, order: PriceOrder): string {
  const until = order.estimatedFinishAt === null ? null
    : words.t("catalog.prices.progress.until", { time: words.format.date(order.estimatedFinishAt, "time") });
  return [stepText(words, order), until].filter(Boolean).join(" ");
}

export function pricesErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (status === BAD_REQUEST ? ({ t }) => t("catalog.prices.errors.400") : defaultStatusText(status)));
}
