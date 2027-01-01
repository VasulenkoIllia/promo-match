// The mark of the price a query names, for the prices a run size puts on the cards (owner's decision 2027-01-01). The
// server marks a model by the price it sends (src/search/conditions.ts); a run size changes the price on the screen
// only, so the mark is read again from the price shown. Pure.
import type { Conditions, Match, QueryParse, ResultVariant, SearchResult } from "./api";
import { priceSpans } from "./format";

const CONDITION_CURRENCY = "EUR";

type PriceBounds = NonNullable<Conditions["priceEur"]>;

// The price the query is held to; null: it names none, or asks for several products
export function askedPrice(parse: QueryParse | null): PriceBounds | null {
  return parse?.status === "ok" && parse.conditions.length === 1 ? parse.conditions[0]?.priceEur ?? null : null;
}

// By the lowest price of the variants, as the server reads a model's
function priceMatch(variants: ResultVariant[], { min, max }: PriceBounds): Match {
  const lowest = priceSpans(variants.map((variant) => variant.price)).find(({ currency }) => currency === CONDITION_CURRENCY)?.min;
  if (lowest === undefined) return "unknown";
  return (min === null || lowest >= min) && (max === null || lowest <= max) ? "fits" : "against";
}

// The same object where the mark stays, so its card does not draw again
export function withPriceMark(result: SearchResult, asked: PriceBounds | null): SearchResult {
  const { conditionMatch } = result;
  if (!asked || !conditionMatch?.priceEur) return result;
  const priceEur = priceMatch(result.variants, asked);
  return priceEur === conditionMatch.priceEur ? result : { ...result, conditionMatch: { ...conditionMatch, priceEur } };
}
