import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorEModel } from "./competitor-e.js";
import type { ScrapedItem } from "./scraper-api.js";

// Shaped like the service's record of the source as of 2026-12-28; the site, codes and prices made up
const page = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "400001", url: "https://shop-e.example/hut-400001", missingSince: null, lastSeenAt: "2026-12-25T09:00:00.000Z",
  data: {
    product_number: "400001", article_number: "A-77", name: "Hut Beispiel", brand: "Wholesaler GmbH", subtitle: "Ein Hut.",
    description: "Ein Hut aus Polyester.", highlights: ["Leicht."], material: "Polyester", currency: "EUR",
    categories: [{ name: "Werbeartikel", url: "https://shop-e.example/w" }, { name: "Mützen", url: "https://shop-e.example/m" }],
    length_mm: "240.0", width_mm: null, height_mm: "120.5", weight_kg: "0.115", country_of_origin: "China",
    colors: [{ name: "Schwarz", code: "#000000" }, { name: "Rot", code: null }], sizes: [], other_choices: [],
    print_options: ["Vollfarbe"], print_positions: ["Vorderseite"],
    priced_choice: { sku: "400001_1_2_Black", color: "Schwarz", print_option: "Vollfarbe", print_position: "Vorderseite" },
    price_tiers: [{ quantity: 25, price: "6.10", list_price: null }, { quantity: 50, price: "4.44", list_price: null },
      { quantity: 100, price: "3.62", list_price: "4.00" }],
    min_quantity: 50, quantity_step: 1,
    stock: { quantity: 1200, is_available: true, delivery_time: "1-2 Wochen", sizes: [] },
    properties: [{ name: "Marke", value: "Beispielmarke" }, { name: "Fassungsvermögen", value: "500 ml" }],
    images: ["https://media.shop-e.example/a.webp?ts=1"], ...data,
  },
});

describe("competitorEModel", () => {
  it("makes one variant of the priced choice, the smallest order primary and the steps below it left out", () => {
    const checks = new Checks();
    const model = competitorEModel(page(), checks);
    expect(model).toMatchObject({
      code: "400001", name: { de: "Hut Beispiel" }, category: { de: ["Werbeartikel", "Mützen"] }, material: { de: "Polyester" },
      // The record's brand is the wholesaler
      brand: "Beispielmarke", dimensions: "240 x 120.5 mm", weightGrams: "115", specFields: { volume: "500 ml" }, countryOfOrigin: null,
      attributes: { articleNumber: "A-77", wholesaler: "Wholesaler GmbH", colours: ["Schwarz", "Rot"], deliveryTime: "1-2 Wochen", countryOfOrigin: "China" },
    });
    expect(model?.variants).toMatchObject([{
      sku: "400001", color: { de: "Schwarz" }, stock: { inStock: 1200, leadTime: "1-2 Wochen" },
      prices: [
        { kind: "catalog", minQuantity: 50, amount: "4.44", isPrimary: true },
        { kind: "catalog", minQuantity: 100, amount: "3.62", isPrimary: false },
      ],
    }]);
    expect(checks.counts).toEqual({});
  });

  it("keeps a product whose stock the shop does not count, and one without a photo", () => {
    const checks = new Checks();
    const model = competitorEModel(page({ stock: { quantity: null, is_available: true, delivery_time: null, sizes: [] }, images: [] }), checks);
    expect(model?.variants[0]?.stock).toBeNull();
    expect(model?.photos).toEqual([]);
    expect(checks.counts).toEqual({ "products without a stock quantity": 1 });
  });

  it("keeps a product without a price, a size or a brand of its own", () => {
    const model = competitorEModel(page({ price_tiers: [], length_mm: null, height_mm: null, properties: [] }), new Checks());
    expect(model).toMatchObject({ dimensions: null, brand: null, variants: [{ prices: [] }] });
  });

  it("gives no price without the smallest order the shop takes, and counts what the page no longer says", () => {
    const checks = new Checks();
    const model = competitorEModel(page({
      min_quantity: null, priced_choice: null, stock: { quantity: 3, is_available: false, delivery_time: "2-3 Wochen", sizes: [] },
    }), checks);
    expect(model?.variants).toMatchObject([{ prices: [], color: {}, stock: { inStock: 3, leadTime: "2-3 Wochen" } }]);
    expect(checks.counts).toEqual({
      "products without a minimum quantity": 1, "products without a price": 1, "products without the colour of their price": 1,
      "products the shop takes no order of now": 1,
    });
  });

  it("leaves out a record without a name", () => {
    const checks = new Checks();
    expect(competitorEModel(page({ name: " " }), checks)).toBeNull();
    expect(checks.counts).toEqual({ "products without a name": 1 });
  });
});
