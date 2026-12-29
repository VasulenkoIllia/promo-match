import { describe, expect, it } from "vitest";
import type { ResultVariant, SearchResult } from "./api";
import {
  ladderLines, MAX_QUANTITY, onlinePriceOf, onlineVariant, parseQuantity, priceAtQuantity, priceLadder, regularPriceOf, stepAt, variantLadder, withQuantityPrices,
} from "./quantity-price";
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

  it("takes the step's own price ordered online", () => {
    const online = (amount: string) => ({ online: { percent: 3, amount } });
    const discounted = variant({
      price: { amount: "1.00", currency: "EUR", minQuantity: 1, ...online("0.97") },
      priceSteps: [{ minQuantity: 500, amount: "0.90", ...online("0.87") }],
    });
    expect(priceAtQuantity(discounted, 600)).toEqual({ amount: "0.90", currency: "EUR", minQuantity: 500, ...online("0.87") });
    expect(onlinePriceOf({ price: priceAtQuantity(discounted, 600) })).toEqual({ amount: "0.87", currency: "EUR", minQuantity: 500 });
    expect(onlinePriceOf(variant({}))).toBeNull();
    // Its steps ordered online, the one the run size takes the same as the site's
    const priced = withQuantityPrices(result([discounted]), 600).variants[0];
    const steps = priced && onlineVariant(priced);
    expect(steps && variantLadder(steps, 600)).toEqual({
      steps: [{ minQuantity: 1, min: 0.97, max: 0.97 }, { minQuantity: 500, min: 0.87, max: 0.87 }], inEffect: 1,
    });
    expect(onlineVariant(variant({}))).toBeNull();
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

  it("keeps the search's own price for the steps, so a priced variant has its whole ladder still", () => {
    const [priced] = withQuantityPrices(result([variant({})]), 600).variants;
    expect(priced?.searchPrice).toEqual({ amount: "1.0000", currency: "EUR", minQuantity: 1 });
    expect(priced && priceLadder(priced)).toEqual([{ minQuantity: 1, amount: "1.0000" }, ...steps]);
    // Priced again for another run size, from the search's own price, not the step's
    const repriced = withQuantityPrices(withQuantityPrices(result([variant({})]), 600), 100).variants[0];
    expect([repriced?.price?.amount, repriced?.searchPrice?.amount]).toEqual(["1.0000", "1.0000"]);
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

describe("stepAt", () => {
  it("takes the largest «from» not over the run size, the first under it, as priceAtQuantity does", () => {
    expect([1, 49, 50, 249, 250, 10_000].map((quantity) => stepAt([50, 250, 1000], quantity))).toEqual([0, 0, 0, 0, 1, 2]);
  });
});

describe("priceLadder", () => {
  it("puts the price first, before its further steps, and has none for a price without steps or no price", () => {
    expect(priceLadder(variant({}))).toEqual([{ minQuantity: 1, amount: "1.0000" }, ...steps]);
    expect(priceLadder(variant({ priceSteps: [] }))).toEqual([]);
    expect(priceLadder(variant({ price: null }))).toEqual([]);
  });
});

describe("ladderLines", () => {
  it("shows the steps of variants that share them as they are, the one a run size takes marked", () => {
    const variants = [variant({ sku: "A" }), variant({ sku: "B" })];
    const line = { currency: "EUR", steps: [{ minQuantity: 1, min: 1, max: 1 }, { minQuantity: 500, min: 0.9, max: 0.9 }, { minQuantity: 2000, min: 0.8, max: 0.8 }] };
    expect(ladderLines(variants, undefined)).toEqual([{ ...line, inEffect: null }]);
    expect(ladderLines(variants, 600)).toEqual([{ ...line, inEffect: 1 }]);
    // Priced for the run size first, as the results page does: the same line
    expect(ladderLines(withQuantityPrices(result(variants), 600).variants, 600)).toEqual([{ ...line, inEffect: 1 }]);
  });

  it("spans the variants' prices at each «from» any of them has, a variant without steps at its own price", () => {
    const own = variant({ sku: "C", price: { amount: "1.2000", currency: "EUR", minQuantity: 1 }, priceSteps: [{ minQuantity: 250, amount: "1.1000" }] });
    const flat = variant({ sku: "D", priceSteps: [] });
    expect(ladderLines([variant({}), own, flat], 300)).toEqual([{
      currency: "EUR", inEffect: 1,
      steps: [
        { minQuantity: 1, min: 1, max: 1.2 }, { minQuantity: 250, min: 1, max: 1.1 },
        { minQuantity: 500, min: 0.9, max: 1.1 }, { minQuantity: 2000, min: 0.8, max: 1.1 },
      ],
    }]);
  });

  it("has no line where no price depends on the quantity, and one per currency that does", () => {
    expect(ladderLines([variant({ priceSteps: [] }), variant({ price: null })], 500)).toEqual([]);
    const pounds = variant({ price: { amount: "2.0000", currency: "GBP", minQuantity: 1 }, priceSteps: [] });
    expect(ladderLines([variant({}), pounds], undefined).map((line) => line.currency)).toEqual(["EUR"]);
  });
});

describe("variantLadder", () => {
  it("gives a variant's own steps for the table, under the supplier's minimum the first marked", () => {
    const fromLot = variant({ price: { amount: "2.0000", currency: "EUR", minQuantity: 50 }, priceSteps: [{ minQuantity: 100, amount: "1.8000" }] });
    expect(variantLadder(fromLot, 25)).toEqual({ steps: [{ minQuantity: 50, min: 2, max: 2 }, { minQuantity: 100, min: 1.8, max: 1.8 }], inEffect: 0 });
    expect(variantLadder(variant({ priceSteps: [] }), 25)).toBeNull();
  });
});

describe("regularPriceOf", () => {
  // Blue Collection: the promotion for one piece below the regular price, a lot below it too
  const onPromotion = variant({ offer: "promotion", regularPrice: "1.6500", priceSteps: [] });

  it("shows the regular price of a marked variant where it is above the price shown", () => {
    expect(regularPriceOf(onPromotion)).toEqual({ amount: "1.6500", currency: "EUR", minQuantity: 1 });
    expect(regularPriceOf({ ...onPromotion, offer: "sale" })?.amount).toBe("1.6500");
  });

  it("shows none without a mark, without a regular price (Axpol, a server of before), or where it is not above", () => {
    expect(regularPriceOf({ ...onPromotion, offer: null })).toBeNull();
    expect(regularPriceOf({ ...onPromotion, regularPrice: null })).toBeNull();
    expect(regularPriceOf(variant({ offer: "sale" }))).toBeNull();
    expect(regularPriceOf({ ...onPromotion, regularPrice: "1.0000" })).toBeNull();
    expect(regularPriceOf({ ...onPromotion, price: null })).toBeNull();
  });

  it("weighs it against the run size's price: a promotion from a larger lot shows it from that lot", () => {
    const fromLot = variant({ offer: "sale", regularPrice: "1.0000", priceSteps: [{ minQuantity: 250, amount: "0.8000" }] });
    expect(regularPriceOf(fromLot)).toBeNull();
    const [priced] = withQuantityPrices(result([fromLot]), 250).variants;
    expect(priced && regularPriceOf(priced)).toEqual({ amount: "1.0000", currency: "EUR", minQuantity: 1 });
    // The lot of the search's own price, as the server gives it
    const fromFifty = variant({ offer: "sale", regularPrice: "2.5000", price: { amount: "2.0000", currency: "EUR", minQuantity: 50 }, priceSteps: [] });
    expect(regularPriceOf(fromFifty)?.minQuantity).toBe(50);
  });
});
