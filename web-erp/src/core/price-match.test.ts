import { describe, expect, it } from "vitest";
import type { ConditionMatch, Conditions, QueryParse, ResultVariant, SearchResult } from "./api";
import { askedPrice, withPriceMark } from "./price-match";
import { withQuantityPrices } from "./quantity-price";

const NO_MATCH: ConditionMatch = { volumeMl: null, materials: null, sizeCm: null, printTechniques: null, sheets: null, gsm: null, priceEur: null };
const condition = (priceEur: Conditions["priceEur"]): Conditions => ({ volumeMl: null, materials: [], sizeCm: null, priceEur });
const parsed = (...conditions: Conditions[]): QueryParse => ({
  status: "ok", englishText: "power bank", conditions, suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null },
});
const variant = (amount: string, steps: ResultVariant["priceSteps"] = [], currency = "EUR"): ResultVariant => ({
  sku: amount, color: null, colorGroups: [], size: null, inStock: null, nextArrival: null, priceSteps: steps, offer: null,
  price: { amount, currency, minQuantity: 1 },
});
const result = (priceEur: ConditionMatch["priceEur"], variants: ResultVariant[]) => (
  { rank: 1, modelId: 1, conditionMatch: { ...NO_MATCH, priceEur }, variants } as unknown as SearchResult
);
const TO_TEN = { min: null, max: 10 };

describe("askedPrice", () => {
  it("is the price of the one product asked for, and of nothing else", () => {
    expect(askedPrice(parsed(condition(TO_TEN)))).toEqual(TO_TEN);
    expect(askedPrice(parsed(condition(null)))).toBeNull();
    expect(askedPrice(parsed(condition(undefined)))).toBeNull();
    expect(askedPrice(parsed(condition(TO_TEN), condition(TO_TEN)))).toBeNull();
    expect(askedPrice({ status: "unavailable", reason: "timed-out" })).toBeNull();
    expect(askedPrice(null)).toBeNull();
  });
});

describe("withPriceMark", () => {
  const steps = [{ minQuantity: 500, amount: "9.5000" }];

  it("reads the mark again by the price a run size puts on the card", () => {
    const over = result("against", [variant("12.0000", steps), variant("13.0000")]);
    const priced = withPriceMark(withQuantityPrices(over, 500), TO_TEN);
    expect(priced.conditionMatch?.priceEur).toBe("fits");
    expect(withPriceMark(withQuantityPrices(over, 100), TO_TEN)).toBe(over);
  });

  it("takes the lowest price of the variants and both bounds as the price itself", () => {
    const at = (amount: string, min: number | null, max: number | null) => (
      withPriceMark(result("unknown", [variant("99.0000"), variant(amount)]), { min, max }).conditionMatch?.priceEur
    );
    expect([at("10.0000", null, 10), at("10.0001", null, 10), at("9.0000", 9, 11), at("8.9900", 9, null)])
      .toEqual(["fits", "against", "fits", "against"]);
  });

  it("knows nothing of a model with no price in euros", () => {
    const shown = withPriceMark(result("fits", [variant("5.0000", [], "USD"), { ...variant("5.0000"), price: null }]), TO_TEN);
    expect(shown.conditionMatch?.priceEur).toBe("unknown");
  });

  it("leaves a result of no such condition as it is", () => {
    const unasked = result(null, [variant("5.0000")]);
    expect(withPriceMark(unasked, TO_TEN)).toBe(unasked);
    const byCode = { ...unasked, conditionMatch: null };
    expect(withPriceMark(byCode, TO_TEN)).toBe(byCode);
    const marked = result("fits", [variant("50.0000")]);
    expect(withPriceMark(marked, null)).toBe(marked);
  });
});
