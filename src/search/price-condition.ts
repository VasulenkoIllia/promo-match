// The price a query's text names, as one more condition of the product it asks for (owner's decision 2027-01-01): held
// against the price on the card, the lowest primary price of a model's active variants (src/search/exact-sql.ts,
// CARD_PRICE_EUR). It orders nothing: a card says whether it fits, and «Лише точні збіги» holds the results to it. Pure.
import { NO_CONDITIONS } from "./conditions.js";
import type { Conditions, PriceRange, ValueRange } from "./query-parse-contract.js";

// Every source gives its prices in it. A price in another currency, or with none said, stays a suggestion without a
// filter: there is no exchange rate here, and a guess would hide what fits.
const CATALOGUE_CURRENCY = "EUR";
// A price said exactly («за 10 євро») takes this much around it, as a size does (src/search/conditions.ts): hardly any
// product costs 10.00 to the cent. The range itself is the condition, so its tick names the bounds that hold.
const EXACT_SHARE_OF_PRICE = 0.1;
const CENTS = 100;

function aroundPrice(price: number): ValueRange {
  const share = (factor: number) => Math.round(price * factor * CENTS) / CENTS;
  return { min: share(1 - EXACT_SHARE_OF_PRICE), max: share(1 + EXACT_SHARE_OF_PRICE) };
}

// null: no price the cards can be held to. A bound of zero is none.
function priceCondition(price: PriceRange | null): ValueRange | null {
  if (price?.currency !== CATALOGUE_CURRENCY) return null;
  const min = price.min || null;
  const max = price.max || null;
  if (min === null && max === null) return null;
  return min !== null && min === max ? aroundPrice(min) : { min, max };
}

// The conditions of the products with the price beside them. Of several products nothing says whose price it is, so none
// takes it; a text of a price alone asks it of whatever its words or its photo find.
export function withPriceCondition(conditions: Conditions[], price: PriceRange | null): Conditions[] {
  const priceEur = priceCondition(price);
  const [only, ...others] = conditions;
  return priceEur === null || others.length ? conditions : [{ ...(only ?? NO_CONDITIONS), priceEur }];
}
