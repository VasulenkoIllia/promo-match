import { describe, expect, it } from "vitest";
import { competitorOffer } from "./matches.js";

const row = {
  modelId: 7, sourceCode: "competitor-b", sourceName: "Shop B", code: "300001", name: "Kugelschreiber",
  pageUrl: "https://shop-b.example/p", priceAmount: "0.26", priceCurrency: "EUR", priceMinQuantity: 400,
  priceTerms: "unprinted-net", savedDiscount: 0, isManual: false, collectedAt: "2026-11-16T08:00:00.000Z",
};

describe("competitorOffer", () => {
  it("gives the price with the competitor's own terms and the day the page was seen", () => {
    expect(competitorOffer(row)).toEqual({
      modelId: 7, source: { code: "competitor-b", name: "Shop B" }, code: "300001", name: "Kugelschreiber",
      pageUrl: "https://shop-b.example/p", price: { amount: "0.26", currency: "EUR", minQuantity: 400 },
      priceTerms: "unprinted-net", isManual: false, collectedAt: "2026-11-16T08:00:00.000Z",
    });
    expect(competitorOffer({ ...row, isManual: true })).toMatchObject({ modelId: 7, isManual: true });
  });

  it("sets the price of an order placed online beside the site's own", () => {
    expect(competitorOffer({ ...row, priceAmount: "1.0100", savedDiscount: null }).price)
      .toEqual({ amount: "1.0100", currency: "EUR", minQuantity: 400, online: { percent: 3, amount: "0.98" } });
  });

  it("gives no price when a part of it is missing, and no terms for a source it does not know", () => {
    expect(competitorOffer({ ...row, priceMinQuantity: null, sourceCode: "elsewhere" }))
      .toMatchObject({ price: null, priceTerms: null });
  });
});
