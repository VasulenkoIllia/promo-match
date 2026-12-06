import { describe, expect, it } from "vitest";
import type { ResultVariant, SearchResult } from "./api";
import { MAX_QUANTITY, parseQuantity, priceAtQuantity, withQuantityPrices } from "./quantity-price";
import { sortResults } from "./sort";

// Prices made up
const steps = [{ minQuantity: 500, amount: "0.9000" }, { minQuantity: 2000, amount: "0.8000" }];

function variant(overrides: Partial<ResultVariant>): ResultVariant {
  return {
    sku: "S1", color: null, colorGroups: [], size: null, inStock: null, nextArrival: null,
    price: { amount: "1.0000", currency: "EUR", minQuantity: 1 }, priceSteps: steps, offer: null, ...overrides,
  };
}

const result = (variants: ResultVariant[], rank = 1) => ({ rank, modelId: rank, variants }) as unknown as SearchResult;

describe("parseQuantity", () => {
  it("takes a whole number from 1, none for an empty field, and refuses the rest", () => {
    expect(["", " ", "1", " 500 ", String(MAX_QUANTITY)].map(parseQuantity)).toEqual([undefined, undefined, 1, 500, MAX_QUANTITY]);
    // A thousands space as typed, as Ukrainian numbers print (no-break and narrow no-break)
    expect(["2 000", "2\u00a0000", "10\u202f000"].map(parseQuantity)).toEqual([2000, 2000, 10_000]);
    expect(["0", "-5", "1.5", "1e3", "abc", String(MAX_QUANTITY + 1)].map(parseQuantity)).toEqual(Array(6).fill("invalid"));
  });
});

describe("priceAtQuantity", () => {
  it("takes the step with the largest «from» not over the run size", () => {
    const amounts = [1, 499, 500, 1999, 2000, 100_000].map((quantity) => priceAtQuantity(variant({}), quantity));
    expect(amounts.map((price) => [price?.amount, price?.minQuantity])).toEqual([
      ["1.0000", 1], ["1.0000", 1], ["0.9000", 500], ["0.9000", 500], ["0.8000", 2000], ["0.8000", 2000],
    ]);
    expect(priceAtQuantity(variant({}), 500)?.currency).toBe("EUR");
  });

  it("keeps the first step under the supplier's minimum, and no price stays none", () => {
    const fromLot = variant({ price: { amount: "2.0000", currency: "EUR", minQuantity: 50 }, priceSteps: [{ minQuantity: 100, amount: "1.8000" }] });
    expect(priceAtQuantity(fromLot, 25)).toEqual({ amount: "2.0000", currency: "EUR", minQuantity: 50 });
    expect(priceAtQuantity(variant({ price: null, priceSteps: [] }), 500)).toBeNull();
  });
});

describe("withQuantityPrices", () => {
  it("prices each variant for the run size", () => {
    const priced = withQuantityPrices(result([variant({ sku: "A" }), variant({ sku: "B", priceSteps: [] })]), 600);
    expect(priced.variants.map((each) => each.price?.amount)).toEqual(["0.9000", "1.0000"]);
  });

  it("gives back the same result without a run size, without steps or under the first step", () => {
    const stepped = result([variant({})]);
    const flat = result([variant({ priceSteps: [] })]);
    expect(withQuantityPrices(stepped, undefined)).toBe(stepped);
    expect(withQuantityPrices(flat, 600)).toBe(flat);
    expect(withQuantityPrices(stepped, 499)).toBe(stepped);
  });
});

describe("the order by price with a run size", () => {
  it("sorts by the run size's prices, as the results page prices them before the order", () => {
    // Dearer for one piece, cheaper from 500
    const stepped = result([variant({})], 1);
    const flat = result([variant({ price: { amount: "0.9500", currency: "EUR", minQuantity: 1 }, priceSteps: [] })], 2);
    const order = (quantity: number | undefined) => sortResults([stepped, flat].map((each) => withQuantityPrices(each, quantity)), "price-asc")
      .map((each) => each.modelId);
    expect(order(undefined)).toEqual([2, 1]);
    expect(order(500)).toEqual([1, 2]);
  });
});
