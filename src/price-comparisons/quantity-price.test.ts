import { describe, expect, it, vi } from "vitest";
import {
  isDeliveryIncluded, isGoodsPrice, type QuantityPrice, quantityPrice, type Scale, stepRuleOf, withDifference,
} from "./quantity-price.js";

// config.ts reads DATABASE_URL on import, through the adapters
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const scale = (...steps: [number, string][]): Scale => ({
  currency: "EUR", steps: steps.map(([minQuantity, amount]) => ({ minQuantity, amount })),
});
const NO_FACTS = { isAnyQuantity: null, quantityStep: null };
const SUPPLIER = stepRuleOf(null, NO_FACTS);
const LADDER = scale([50, "2.00"], [100, "1.50"], [500, "1.20"]);
const price = (amount: string): QuantityPrice => ({ kind: "price", amount, currency: "EUR", isLowest: false });

describe("quantityPrice", () => {
  it("holds a supplier's lower step between two steps and past the last", () => {
    expect(quantityPrice([LADDER], 100, SUPPLIER, null)).toEqual(price("1.50"));
    expect(quantityPrice([LADDER], 499, SUPPLIER, null)).toEqual(price("1.50"));
    expect(quantityPrice([LADDER], 10_000, SUPPLIER, null)).toEqual(price("1.20"));
  });

  it("names the smallest order below it, never the first step's price", () => {
    expect(quantityPrice([LADDER], 49, SUPPLIER, null)).toEqual({ kind: "minimum", quantity: 50 });
  });

  it("gives competitor-a's and competitor-f's price for the quantities of the scale alone", () => {
    const page = scale([250, "3.10"]);
    expect(quantityPrice([page], 250, stepRuleOf("competitor-a", NO_FACTS), null)).toEqual(price("3.10"));
    expect(quantityPrice([page], 500, stepRuleOf("competitor-a", NO_FACTS), null)).toEqual({ kind: "own-steps", quantities: [250], isAll: true });
    expect(quantityPrice([LADDER], 250, stepRuleOf("competitor-f", { ...NO_FACTS, quantityStep: "1" }), null))
      .toEqual({ kind: "own-steps", quantities: [50, 100, 500], isAll: true });
  });

  it("reads of competitor-d's record whether any quantity is sold, and takes no order past its last step", () => {
    const any = stepRuleOf("competitor-d", { ...NO_FACTS, isAnyQuantity: "true" });
    expect(quantityPrice([LADDER], 250, any, null)).toEqual(price("1.50"));
    expect(quantityPrice([LADDER], 501, any, null)).toEqual({ kind: "maximum", quantity: 500 });
    for (const isAnyQuantity of ["false", null]) {
      expect(quantityPrice([LADDER], 250, stepRuleOf("competitor-d", { ...NO_FACTS, isAnyQuantity }), null))
        .toEqual({ kind: "own-steps", quantities: [50, 100, 500], isAll: true });
    }
  });

  it("holds competitor-e to its quantity step, counted from the smallest order", () => {
    const byFifty = stepRuleOf("competitor-e", { ...NO_FACTS, quantityStep: "50" });
    expect(quantityPrice([LADDER], 250, byFifty, null)).toEqual(price("1.50"));
    expect(quantityPrice([LADDER], 260, byFifty, null)).toEqual({ kind: "increment", minimum: 50, increment: 50 });
    expect(quantityPrice([LADDER], 250, stepRuleOf("competitor-e", NO_FACTS), null)).toEqual({ kind: "own-steps", quantities: [50, 100, 500], isAll: true });
  });

  it("takes the lowest of the variants priced for the quantity and says they differ", () => {
    const dearer = scale([100, "1.80"]);
    expect(quantityPrice([dearer, LADDER], 100, SUPPLIER, null)).toEqual({ ...price("1.50"), isLowest: true });
    // The other variant starts at 100 pieces: at 60 only one has a price, and none differs from it
    expect(quantityPrice([dearer, LADDER], 60, SUPPLIER, null)).toEqual(price("2.00"));
    expect(quantityPrice([scale([1, "1.5"]), scale([1, "1.50"])], 1, SUPPLIER, null)).toEqual(price("1.5"));
  });

  it("gives one reason for all the variants: the smallest order, or every quantity priced", () => {
    expect(quantityPrice([scale([100, "1"]), scale([25, "1"])], 10, SUPPLIER, null)).toEqual({ kind: "minimum", quantity: 25 });
    const own = stepRuleOf("competitor-a", NO_FACTS);
    expect(quantityPrice([scale([500, "1"]), scale([250, "1"]), scale([250, "2"])], 100, own, null))
      .toEqual({ kind: "own-steps", quantities: [250, 500], isAll: true });
  });

  it("names only the nearest priced quantities of a long scale", () => {
    const long = scale([10, "9"], [20, "8"], [50, "7"], [100, "6"], [200, "5"], [500, "4"]);
    const own = stepRuleOf("competitor-f", NO_FACTS);
    expect(quantityPrice([long], 60, own, null)).toEqual({ kind: "own-steps", quantities: [50, 100], isAll: false });
    expect(quantityPrice([long], 5, own, null)).toEqual({ kind: "own-steps", quantities: [10], isAll: false });
    expect(quantityPrice([long], 900, own, null)).toEqual({ kind: "own-steps", quantities: [500], isAll: false });
  });

  it("says a product has no price", () => {
    expect(quantityPrice([], 100, SUPPLIER, null)).toEqual({ kind: "no-price" });
    expect(quantityPrice([scale()], 100, SUPPLIER, null)).toEqual({ kind: "no-price" });
  });

  it("puts the price of an order placed online beside the site's own", () => {
    expect(quantityPrice([LADDER], 100, stepRuleOf("competitor-c", NO_FACTS), 3))
      .toEqual({ ...price("1.50"), online: { percent: 3, amount: "1.46" } });
  });
});

describe("isGoodsPrice", () => {
  it("compares only prices without printing and delivery", () => {
    expect(isGoodsPrice("unprinted-net", false)).toBe(true);
    expect(isGoodsPrice("unprinted-print-required", false)).toBe(true);
    expect(isGoodsPrice("unprinted-net", true)).toBe(false);
    for (const terms of ["page-quantity", "print-unknown-net", "printed-plus-setup", "printed-no-setup", "printed-net",
      "printed-extra-required", "all-in", null] as const) {
      expect(isGoodsPrice(terms, false)).toBe(false);
    }
  });
});

describe("isDeliveryIncluded", () => {
  it("is of the sites that deliver within the price, but where the delivery is paid on top", () => {
    expect(isDeliveryIncluded("competitor-a", "page-quantity", null)).toBe(true);
    expect(isDeliveryIncluded("competitor-e", "all-in", null)).toBe(true);
    expect(isDeliveryIncluded("competitor-f", "printed-extra-required", "0")).toBe(true);
    expect(isDeliveryIncluded("competitor-f", "unprinted-net", "0.00")).toBe(true);
    expect(isDeliveryIncluded("competitor-f", "unprinted-net", "9.95")).toBe(false);
    expect(isDeliveryIncluded("competitor-f", "printed-no-setup", null)).toBe(false);
    expect(isDeliveryIncluded("competitor-d", "printed-no-setup", null)).toBe(false);
    expect(isDeliveryIncluded(null, null, null)).toBe(false);
  });
});

describe("withDifference", () => {
  it("gives the difference from our purchase price, either way", () => {
    expect(withDifference(price("1.2000"), price("0.8000"))).toEqual({ ...price("1.2000"), difference: { amount: "0.4000", percent: 50 } });
    expect(withDifference(price("0.1"), price("0.3"))).toEqual({ ...price("0.1"), difference: { amount: "-0.2000", percent: -67 } });
  });

  it("gives none without a purchase price, in another currency and where the competitor has no price", () => {
    expect(withDifference(price("1.20"), undefined)).toEqual(price("1.20"));
    expect(withDifference(price("1.20"), { kind: "minimum", quantity: 500 })).toEqual(price("1.20"));
    expect(withDifference(price("1.20"), price("0"))).toEqual(price("1.20"));
    expect(withDifference(price("1.20"), { kind: "price", amount: "1", currency: "PLN", isLowest: false })).toEqual(price("1.20"));
    expect(withDifference({ kind: "no-price" }, price("1"))).toEqual({ kind: "no-price" });
  });
});
