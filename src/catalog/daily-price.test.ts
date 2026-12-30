import { describe, expect, it } from "vitest";
import { type DailyFacts, dailyPriceOf } from "./daily-price.js";

// Prices made up
type Variant = Parameters<typeof dailyPriceOf>[0][number];
const variant = (...steps: [number, string][]): Variant => {
  const [first, ...rest] = steps.map(([minQuantity, amount]) => ({ minQuantity, amount }));
  return { price: first ? { ...first, currency: "EUR" } : null, priceSteps: rest };
};
const facts = (changes: Partial<DailyFacts> = {}): DailyFacts => ({
  competitor: "competitor-e", priceTerms: null, isAnyQuantity: null, quantityStep: "1", deliveryPrice: null, onlinePercent: null, ...changes,
});
const step = (quantity: number, amount: string, isLowest = false) => ({ kind: "price", quantity, amount, currency: "EUR", isLowest });

describe("dailyPriceOf", () => {
  it("gives every quantity of the scale with what the price holds", () => {
    expect(dailyPriceOf([variant([25, "3.0000"], [50, "2.5000"], [100, "2.0000"])], facts())).toEqual({
      priceTerms: "all-in", isDeliveryIncluded: true, isOwnSteps: false, limit: null,
      steps: [step(25, "3.0000"), step(50, "2.5000"), step(100, "2.0000")],
    });
  });

  it("takes the lowest of the variants at each quantity, as a comparison does, and marks where they differ", () => {
    const variants = [variant([10, "3.0000"], [100, "2.0000"]), variant([10, "3.0000"], [50, "2.4000"], [100, "2.2000"]), variant()];
    expect(dailyPriceOf(variants, facts({ competitor: "competitor-c" }))?.steps)
      .toEqual([step(10, "3.0000"), step(50, "2.4000", true), step(100, "2.0000", true)]);
  });

  it("gives a quantity one variant alone is sold from that variant's price", () => {
    const variants = [variant([10, "3.0000"]), variant([100, "5.0000"])];
    expect(dailyPriceOf(variants, facts({ competitor: "competitor-g" }))?.steps).toEqual([step(10, "3.0000"), step(100, "3.0000", true)]);
  });

  it("says where only the named quantities have a price", () => {
    const daily = (changes: Partial<DailyFacts>) => dailyPriceOf([variant([250, "1.0000"])], facts(changes));
    expect(daily({ competitor: "competitor-a" })?.isOwnSteps).toBe(true);
    expect(daily({ competitor: "competitor-d", isAnyQuantity: "false" })?.isOwnSteps).toBe(true);
    expect(daily({ competitor: "competitor-d", isAnyQuantity: "true" })?.isOwnSteps).toBe(false);
  });

  it("says which quantities a comparison has no price for", () => {
    const limit = (changes: Partial<DailyFacts>) => dailyPriceOf([variant([50, "2.0000"], [500, "1.0000"])], facts(changes))?.limit;
    expect(limit({ competitor: "competitor-d", isAnyQuantity: "true" })).toEqual({ kind: "maximum", quantity: 500 });
    expect(limit({ competitor: "competitor-d", isAnyQuantity: "false" })).toBeNull();
    expect(limit({ quantityStep: "25" })).toEqual({ kind: "increment", minimum: 50, increment: 25 });
    expect(limit({ quantityStep: "1" })).toBeNull();
  });

  it("reads the product's own terms, and a delivery asked for on top", () => {
    expect(dailyPriceOf([variant([1, "1.0000"])], facts({ competitor: "competitor-f", priceTerms: "unprinted-net", deliveryPrice: "4.90" })))
      .toMatchObject({ priceTerms: "unprinted-net", isDeliveryIncluded: false });
  });

  it("sets the online price beside each quantity's own", () => {
    const daily = dailyPriceOf([variant([1, "1.0000"], [50, "0.8000"])], facts({ competitor: "competitor-c", onlinePercent: 3 }));
    expect(daily?.steps.map(({ online }) => online)).toEqual([{ percent: 3, amount: "0.97" }, { percent: 3, amount: "0.78" }]);
  });

  it("is null without a price", () => {
    expect(dailyPriceOf([], facts())).toBeNull();
    expect(dailyPriceOf([variant()], facts())).toBeNull();
  });
});
