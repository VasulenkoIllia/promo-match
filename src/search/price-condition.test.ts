import { describe, expect, it } from "vitest";
import { conditionMatch, exactMatch, hasConditions, nearConditions, NO_CONDITIONS, NO_FACTS } from "./conditions.js";
import { withPriceCondition } from "./price-condition.js";
import { type Conditions, type PriceRange, readParsedQuery } from "./query-parse-contract.js";

const euro = (min: number | null, max: number | null): PriceRange => ({ min, max, currency: "EUR" });
const powerbank: Conditions = { ...NO_CONDITIONS, materials: ["aluminium"] };
const priceOf = (price: PriceRange | null) => withPriceCondition([powerbank], price)[0]?.priceEur;

describe("withPriceCondition", () => {
  it("holds the one product of a query to the price it names, beside its other conditions", () => {
    expect(withPriceCondition([powerbank], euro(null, 10))).toEqual([{ ...powerbank, priceEur: { min: null, max: 10 } }]);
    expect(priceOf(euro(5, 10))).toEqual({ min: 5, max: 10 });
  });

  it("gives a price said exactly the room the tick then names", () => {
    expect(priceOf(euro(10, 10))).toEqual({ min: 9, max: 11 });
    expect(priceOf(euro(0.55, 0.55))).toEqual({ min: 0.5, max: 0.61 });
  });

  it("leaves a price in another currency, or with none said, a suggestion", () => {
    expect(priceOf({ min: null, max: 400, currency: "UAH" })).toBeUndefined();
    expect(priceOf({ min: null, max: 10, currency: null })).toBeUndefined();
    expect(withPriceCondition([powerbank], null)).toEqual([powerbank]);
  });

  it("reads a bound of zero as none", () => {
    expect(priceOf(euro(0, 10))).toEqual({ min: null, max: 10 });
    expect(priceOf(euro(0, null))).toBeUndefined();
  });

  it("gives it to none of several products, whose price it is not said", () => {
    const products = [powerbank, NO_CONDITIONS];
    expect(withPriceCondition(products, euro(null, 10))).toEqual(products);
  });

  it("holds a query of a price alone to it, as one of a print technique alone", () => {
    expect(withPriceCondition([], euro(null, 10))).toEqual([{ ...NO_CONDITIONS, priceEur: { min: null, max: 10 } }]);
  });
});

describe("the reading of a price", () => {
  it("reaches the product's conditions and stays among the suggestions, from a reading kept before the rule too", () => {
    const kept = JSON.stringify({
      products: [{ phrase: "power bank 10000 mAh", volumeMl: null, materials: [], sizeCm: null }],
      sharedCategories: [], colors: [], price: euro(null, 10),
    });
    const { conditions, suggestedFilters, dropped } = readParsedQuery(kept, new Set());
    expect(conditions).toEqual([{ ...NO_CONDITIONS, priceEur: { min: null, max: 10 } }]);
    expect(suggestedFilters.price).toEqual(euro(null, 10));
    expect(dropped).toEqual([]);
  });
});

describe("a model against the price", () => {
  const upTo10: Conditions = { ...NO_CONDITIONS, priceEur: { min: null, max: 10 } };
  const word = (asked: Conditions, priceEur: number | null) => conditionMatch(asked, { ...NO_FACTS, priceEur }).priceEur;

  it("fits within the bounds, themselves included, and goes against a cent past them", () => {
    expect([9.99, 10, 10.01].map((price) => word(upTo10, price))).toEqual(["fits", "fits", "against"]);
    const from5 = { ...NO_CONDITIONS, priceEur: { min: 5, max: 10 } };
    expect([4.99, 5].map((price) => word(from5, price))).toEqual(["against", "fits"]);
  });

  it("is unknown without a price in euro, and asked of no query that names none", () => {
    expect(word(upTo10, null)).toBe("unknown");
    expect(word(NO_CONDITIONS, 9)).toBeNull();
  });

  it("says the same on the card as in the exact filter, never «near»", () => {
    const facts = { ...NO_FACTS, priceEur: 10.5 };
    expect(exactMatch(upTo10, facts).priceEur).toBe("against");
    expect(nearConditions(upTo10, facts)).toEqual([]);
    expect(hasConditions(upTo10)).toBe(true);
  });
});
