// The price of a run size (тираж, managers' test 2026-12-02 item 10, owner's decision 2026-12-07): of a variant's price
// and its further steps, the step with the largest «from N pieces» not over the run size; under the first step, the first
// step's price, which the card marks as the supplier's minimum. A new run size is no new paid search: the server sends
// every step with each search. Pure.
import type { ResultVariant, SearchResult } from "./api";
import { parseWholeNumber } from "./format";

// As the minimum stock's bound, far above any supplier's last step
export const MAX_QUANTITY = 10_000_000;

// The field: empty is no run size, the prices as the search gave them. Spaces go, so «2 000» pasted from a letter or a
// sheet reads, as the field's own error writes the bound.
const SPACES = /\s/g;

export function parseQuantity(value: string): number | undefined | "invalid" {
  return parseWholeNumber(value.replace(SPACES, ""), MAX_QUANTITY);
}

export function priceAtQuantity(variant: ResultVariant, quantity: number): ResultVariant["price"] {
  const { price } = variant;
  if (!price) return null;
  const step = variant.priceSteps.filter((each) => each.minQuantity <= quantity).at(-1);
  return step ? { ...price, amount: step.amount, minQuantity: step.minQuantity } : price;
}

// The result with each variant's price for the run size; the same object without one or where no price changes, so the
// cards that did not change keep their memo
export function withQuantityPrices(result: SearchResult, quantity: number | undefined): SearchResult {
  if (quantity === undefined) return result;
  const prices = result.variants.map((variant) => priceAtQuantity(variant, quantity));
  if (prices.every((price, index) => price === result.variants[index]?.price)) return result;
  return { ...result, variants: result.variants.map((variant, index) => ({ ...variant, price: prices[index] ?? null })) };
}
