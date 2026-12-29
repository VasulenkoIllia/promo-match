// The price of a run size (тираж, managers' test 2026-12-02 item 10, owner's decision 2026-12-07): of a variant's price
// and its further steps, the step with the largest «from N pieces» not over the run size; under the first step, the first
// step's price, which the card marks as the supplier's minimum. A new run size is no new paid search: the server sends
// every step with each search. Pure.
import type { PriceStep, ResultVariant, SearchResult } from "./api";
import { amountOf, parseWholeNumber } from "./format";

// As the minimum stock's bound, far above any supplier's last step
export const MAX_QUANTITY = 10_000_000;

// The field: empty is no run size, the prices as the search gave them. Spaces go, so «2 000» pasted from a letter or a
// sheet reads, as the field's own error writes the bound.
const SPACES = /\s/g;

export function parseQuantity(value: string): number | undefined | "invalid" {
  return parseWholeNumber(value.replace(SPACES, ""), MAX_QUANTITY);
}

// Of steps from these quantities, ascending, the one a run size takes: the largest «from» not over it, the first under
// the first. The one rule for the card's price, its bold step and the table's.
export function stepAt(fromQuantities: number[], quantity: number): number {
  return Math.max(fromQuantities.findLastIndex((from) => from <= quantity), 0);
}

// A variant's whole ladder of steps (owner's decision 2026-12-07, the steps on the card): its price as the search gave
// it, kept in searchPrice once a run size priced it, then the further ones; none where the price does not depend on the
// quantity
export function priceLadder(variant: ResultVariant): PriceStep[] {
  const first = variant.searchPrice ?? variant.price;
  if (!first || !variant.priceSteps.length) return [];
  return [stepOf(first), ...variant.priceSteps];
}

const stepOf = ({ minQuantity, amount, online }: PriceStep): PriceStep => ({ minQuantity, amount, ...(online ? { online } : {}) });

// The search's own price object where the run size takes the first step, so a result that does not change stays the same
export function priceAtQuantity(variant: ResultVariant, quantity: number): ResultVariant["price"] {
  const first = variant.searchPrice ?? variant.price;
  const ladder = priceLadder(variant);
  const index = stepAt(ladder.map((step) => step.minQuantity), quantity);
  const step = ladder[index];
  return first && index && step ? { currency: first.currency, ...stepOf(step) } : first ?? null;
}

// The result with each variant's price for the run size, the search's own kept for its steps (a result priced again
// keeps it); the same object without one or where no price changes, so a sort sees no change
export function withQuantityPrices(result: SearchResult, quantity: number | undefined): SearchResult {
  if (quantity === undefined) return result;
  const prices = result.variants.map((variant) => priceAtQuantity(variant, quantity));
  if (prices.every((price, index) => price === result.variants[index]?.price)) return result;
  return {
    ...result,
    variants: result.variants.map((variant, index) => ({
      ...variant, price: prices[index] ?? null, searchPrice: variant.searchPrice ?? variant.price,
    })),
  };
}

export interface StepSpan {
  minQuantity: number;
  // The lowest and the highest of the variants' prices from that many pieces; one variant's: both its price
  min: number;
  max: number;
}

export interface LadderLine {
  currency: string;
  steps: StepSpan[];
  // The step the run size takes; null without one
  inEffect: number | null;
}

// A ladder's price for a quantity
function amountAt(ladder: PriceStep[], quantity: number): number | null {
  const step = ladder[stepAt(ladder.map((each) => each.minQuantity), quantity)];
  return step ? amountOf(step.amount) : null;
}

// A step of each of these ladders' «from N pieces», with the span of their prices at N
function stepSpans(ladders: PriceStep[][]): StepSpan[] {
  const froms = [...new Set(ladders.flat().map((step) => step.minQuantity))].sort((left, right) => left - right);
  return froms.flatMap((from) => {
    const amounts = ladders.flatMap((ladder) => amountAt(ladder, from) ?? []);
    return amounts.length ? [{ minQuantity: from, min: Math.min(...amounts), max: Math.max(...amounts) }] : [];
  });
}

// The steps of a model's variants, one line per currency: each «from N pieces» of any variant's ladder with the span of
// the variants' prices from N, so a model whose variants share their steps shows them as they are. None where no
// variant's price depends on the quantity.
export function ladderLines(variants: ResultVariant[], quantity: number | undefined): LadderLine[] {
  const byCurrency = new Map<string, PriceStep[][]>();
  for (const variant of variants) {
    const first = variant.searchPrice ?? variant.price;
    if (!first) continue;
    const ladder = priceLadder(variant);
    byCurrency.set(first.currency, [...byCurrency.get(first.currency) ?? [], ladder.length ? ladder : [first]]);
  }
  return [...byCurrency].flatMap(([currency, ladders]) => {
    const steps = ladders.some((ladder) => ladder.length > 1) ? stepSpans(ladders) : [];
    if (steps.length < 2) return [];
    const inEffect = quantity === undefined ? null : stepAt(steps.map((step) => step.minQuantity), quantity);
    return [{ currency, steps, inEffect }];
  });
}

// One variant's steps as a line of the table, its own price at each
export function variantLadder(variant: ResultVariant, quantity: number | undefined): Omit<LadderLine, "currency"> | null {
  const steps = stepSpans([priceLadder(variant)]);
  if (steps.length < 2) return null;
  return { steps, inEffect: quantity === undefined ? null : stepAt(steps.map((step) => step.minQuantity), quantity) };
}

// The price without the supplier's promotion where the screen shows it (decision 2026-12-07): a variant with a mark
// whose regular price is above the price shown, which with a run size is its step's. The regular price is the server's
// for the lot of the search's own price and holds for any larger run: Blue Collection's has no steps of its own. Axpol
// gives none.
export function regularPriceOf(variant: ResultVariant): ResultVariant["price"] {
  const { price, regularPrice } = variant;
  const lot = variant.searchPrice ?? price;
  const shown = price ? amountOf(price.amount) : null;
  const regular = regularPrice ? amountOf(regularPrice) : null;
  if (variant.offer === null || !price || !lot || !regularPrice || shown === null || regular === null || regular <= shown) return null;
  return { amount: regularPrice, currency: price.currency, minQuantity: lot.minQuantity };
}

// The price of an order placed online where the competitor gives a discount on it, as a price of its own: with a run size
// its step's, as the price shown is
export function onlinePriceOf({ price }: Pick<ResultVariant, "price">): ResultVariant["price"] {
  return price?.online ? { amount: price.online.amount, currency: price.currency, minQuantity: price.minQuantity } : null;
}

// The variant as if each of its prices were the one ordered online, for its steps; null where the site gives no discount
export function onlineVariant(variant: ResultVariant): ResultVariant | null {
  const price = onlinePriceOf(variant);
  if (!price) return null;
  return {
    ...variant, price, searchPrice: variant.searchPrice && onlinePriceOf({ price: variant.searchPrice }),
    priceSteps: variant.priceSteps.flatMap(({ minQuantity, online }) => (online ? [{ minQuantity, amount: online.amount }] : [])),
  };
}
