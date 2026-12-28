import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorDModel } from "./competitor-d.js";
import type { ScrapedItem } from "./scraper-api.js";

// Shaped like the service's record of the source as of 2026-12-28; the site, codes and prices made up
const page = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "PRD-AAAA1111", url: "https://shop-d.example/p/stift", missingSince: null, lastSeenAt: "2026-12-25T10:00:00.000Z",
  data: {
    product_id: "PRD-AAAA1111", sku: "PEN-12345", article_number: "ART-2", name: "Stift Beispiel", brand: null, description: "Ein Stift.",
    categories: [{ name: "Stifte", url: "https://shop-d.example/c/stifte" }], currency: "EUR", accepts_any_quantity: true,
    price_tiers: [{ quantity: 50, price: "1.79", list_price: "2.1" }, { quantity: 100, price: "1.5", list_price: null }],
    setup_charge: "25", logo_charge: "30", production_days: 4, availability: { colors: 2, colors_out_of_stock: 1 },
    articles: [
      { article_number: "ART-1", partner_number: "MO1234-03", options: [
        { label: "Tintenfarbe", value: "Blau", color_hex: "#0000FF" }, { label: "Gehäusefarbe", value: "Schwarz", color_hex: "#000000" }] },
      { article_number: "ART-2", partner_number: "ABC-DEF", options: [{ label: "Product Color", value: "Red", color_hex: null }] },
      { article_number: "ART-3", partner_number: null, options: [{ label: "Produkt Farbe", value: "Farbmix bestellen", color_hex: null }] },
    ],
    unoffered_articles: [{ article_number: "ART-9", partner_number: null, options: [] }],
    printing: { method: "Siebdruck", position: "Vorderseite", size: "4 cm W x 1 cm H", colors: ["Schwarz"], max_lines: 3, max_characters_per_line: 20 },
    properties: [{ name: "Material", value: "Kunststoff" }, { name: "Produktgröße", value: "1,2 cm W x 14 cm H" },
      { name: "Fassungsvermögen", value: "350 ml" }],
    weights_g: ["10.5"], countries_of_origin: ["CN"], customs_codes: [],
    images: ["https://img.shop-d.example/compress?imageUrl=https%3A%2F%2Fcdn.example%2Fa.png&width=1200",
      "https://img.shop-d.example/compress?imageUrl=https%3A%2F%2Fcdn.example%2Fb.png&width=1200"],
    ...data,
  },
});

describe("competitorDModel", () => {
  it("makes a variant of each article with the page's scale, its colour and the supplier's article it names", () => {
    const checks = new Checks();
    const model = competitorDModel(page(), checks);
    expect(model).toMatchObject({
      // The number the page shows, not the id of its address
      code: "PEN-12345", externalId: "PRD-AAAA1111", name: { de: "Stift Beispiel" }, category: { de: ["Stifte"] }, material: { de: "Kunststoff" },
      dimensions: "1,2 cm W x 14 cm H", specFields: { volume: "350 ml" }, weightGrams: "10.5", countryOfOrigin: "CN",
      attributes: { pageUrl: "https://shop-d.example/p/stift", priceTerms: "printed-plus-setup", setupCharge: "25" },
    });
    const scale = [
      { kind: "catalog", currency: "EUR", minQuantity: 50, amount: "1.79", isPrimary: true, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 100, amount: "1.5", isPrimary: false, validUntil: null },
    ];
    expect(model?.variants.map((variant) => [variant.sku, variant.color, variant.prices, variant.attributes.supplierRef])).toEqual([
      ["ART-1", { de: "Schwarz" }, scale, { source: "midocean", code: "MO1234-03" }],
      ["ART-2", { de: "Red" }, scale, undefined],
      // An assortment of colours is no colour
      ["ART-3", {}, scale, undefined],
    ]);
    // The photos are of the article the page opens with
    expect(model?.photos.map((photo) => photo.variantLinks)).toEqual([[{ sku: "ART-2", position: 0 }], [{ sku: "ART-2", position: 1 }]]);
    expect(JSON.stringify(model)).not.toContain("ART-9");
    expect(checks.counts).toEqual({
      "articles without a supplier's number": 1, "supplier's numbers of suppliers we do not import": 1,
    });
  });

  it("says of each product what its price holds", () => {
    const termsOf = (data: Record<string, unknown>, checks = new Checks()) => competitorDModel(page(data), checks)?.attributes.priceTerms;
    expect(termsOf({ printing: null })).toBe("unprinted-net");
    expect(termsOf({ setup_charge: "0" })).toBe("printed-no-setup");
    expect(termsOf({ setup_charge: null })).toBe("printed-net");
    // A record of another shape claims nothing, and the import counts it
    const checks = new Checks();
    expect(termsOf({ printing: undefined }, checks)).toBe("print-unknown-net");
    expect(checks.counts).toMatchObject({ "products that do not say whether their price holds the printing": 1 });
  });

  it("reads the colour from the page's properties when the articles differ only by their ink", () => {
    const articles = ["Blau", "Schwarz"].map((value, index) => ({
      article_number: `ART-${index}`, partner_number: null, options: [{ label: "Tintenfarbe", value, color_hex: null }],
    }));
    const coloursOf = (properties: unknown[], checks = new Checks()) => competitorDModel(page({ articles, properties }), checks)
      ?.variants.map((variant) => variant.color);
    expect(coloursOf([{ name: "Produkt Farbe", value: "Transparent" }])).toEqual([{ de: "Transparent" }, { de: "Transparent" }]);
    // Every colour sold is not the colour of an article
    expect(coloursOf([{ name: "Produkt Farbe", value: "Rot, Blau, Grün" }])).toEqual([{}, {}]);
    const checks = new Checks();
    expect(coloursOf([], checks)).toEqual([{}, {}]);
    expect(checks.counts).toMatchObject({ "articles without a colour": 2, "photos tied to no article": 1 });
  });

  it("takes no weight or country that is not the same for every article", () => {
    const model = competitorDModel(page({ weights_g: ["10", "12"], countries_of_origin: ["CN", "DE"] }), new Checks());
    expect(model).toMatchObject({ weightGrams: null, countryOfOrigin: null });
  });

  it("reads the shop's other spellings of a country, and counts one it does not know", () => {
    const checks = new Checks();
    const countryOf = (country: string) => competitorDModel(page({ countries_of_origin: [country] }), checks)?.countryOfOrigin;
    expect([countryOf("PRC"), countryOf("IND"), countryOf("Asien")]).toEqual(["CN", "IN", null]);
    expect(checks.counts).toMatchObject({ "unreadable countries of origin": 1 });
  });

  it("leaves out a product with no article for this country, and counts it", () => {
    const checks = new Checks();
    expect(competitorDModel(page({ articles: [] }), checks)).toBeNull();
    expect(checks.counts).toEqual({ "products closed for this country, without an article": 1 });
    const renamed = new Checks();
    expect(competitorDModel(page({ articles: undefined }), renamed)).toBeNull();
    expect(renamed.counts).toEqual({ "products without a list of articles": 1 });
  });

  it("keeps a product without a price", () => {
    const checks = new Checks();
    expect(competitorDModel(page({ price_tiers: [] }), checks)?.variants.every((variant) => !variant.prices.length)).toBe(true);
    expect(checks.counts).toMatchObject({ "products without a price": 1 });
  });
});
