import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorGModel } from "./competitor-g.js";
import { normalizeItems } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";

const photo = (name: string): string => `https://img.shop-g.example/media/${name}.jpeg`;

const article = (data: Record<string, unknown> = {}) => ({
  article_number: "44-MO1234-03", name: "Flasche Beispiel - schwarz", ean: "4000000000013", color: "schwarz", size: null, options: [],
  material: "Edelstahl", weight_kg: "0.270000", image_url: photo("black"), min_quantity: 25,
  price_tiers: [{ quantity: 25, price: "4.94", list_price: null }, { quantity: 50, price: "4.8", list_price: null }], sample_price: "4.8", ...data,
});
const red = { article_number: "44-MO1234-05", name: "Flasche Beispiel - rot", ean: "4000000000020", color: "rot", image_url: photo("red") };
const method = (colors: number | null, technique: string | null = "Siebdruck") => ({ code: `S-${colors}`, name: `Siebdruck ${colors}-farbig`, technique, colors });

// Shaped like the service's record of the source as of 2026-12-29; the site, codes and prices made up
const page = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "70001", url: "https://shop-g.example/flasche-beispiel-44-mo1234-c", missingSince: null, lastSeenAt: "2026-12-27T09:00:00.000Z",
  data: {
    product_id: "70001", sku: "44-MO1234-C", name: "Flasche Beispiel", description: "Hält 5 Stunden heiß.", links: [],
    categories: [{ name: "Trinkflaschen", url: "https://shop-g.example/t" }, { name: "Isolierflaschen", url: "https://shop-g.example/i" }],
    brand: "Beispielmarke", material: "Edelstahl", country_of_origin: "China", customs_code: "96170000",
    dimensions: "Länge: 7 cm, Breite: 7 cm, Höhe: 25,5 cm", weight_with_packaging: "310 g", properties: [{ name: "Volumen", value: "530.0 Mililiter" }],
    images: [photo("black"), photo("black-2"), photo("red"), photo("red-2")], currency: "EUR", vat_rate_percent: 19,
    articles: [article(), article(red)], unavailable_articles: [], is_print_only: false,
    print_positions: [{ code: "1", name: "Vorderseite" }], print_methods: [method(1), method(2)], print_layouts: [],
    stock: [{ article_number: "44-MO1234-03", quantity: 120, incoming: [{ quantity: 500, expected_on: "2027-03-01" }, { quantity: 80, expected_on: "2027-02-01" }] }],
    ...data,
  },
});

const modelOf = (data: Record<string, unknown>, checks = new Checks()) => competitorGModel(page(data), checks);

describe("competitorGModel", () => {
  it("makes a variant of each article with its own EAN, stock, scale and supplier's code", () => {
    const checks = new Checks();
    const model = competitorGModel(page(), checks);
    expect(model).toMatchObject({
      code: "44-MO1234-C", externalId: "70001", name: { de: "Flasche Beispiel" }, category: { de: ["Trinkflaschen", "Isolierflaschen"] },
      material: { de: "Edelstahl" }, brand: "Beispielmarke", dimensions: "7 x 7 x 25,5 cm", weightGrams: "270", specFields: { volume: "530.0 ml" },
      printing: { techniques: ["Siebdruck"], positions: ["Vorderseite"] },
      attributes: { priceTerms: "unprinted-net", dimensions: "Länge: 7 cm, Breite: 7 cm, Höhe: 25,5 cm", countryOfOrigin: "China" },
    });
    expect(model?.variants).toMatchObject([
      { sku: "44-MO1234-03", ean: "4000000000013", color: { de: "schwarz" }, attributes: { supplierRef: { source: "midocean", code: "MO1234-03" } },
        stock: { inStock: 120, nextArrivalQuantity: 80, arrivals: [{ quantity: 80 }, { quantity: 500 }] } },
      { sku: "44-MO1234-05", ean: "4000000000020", color: { de: "rot" }, attributes: { supplierRef: { source: "midocean", code: "MO1234-05" } }, stock: null },
    ]);
    expect(model?.variants[0]?.prices).toMatchObject([
      { kind: "catalog", currency: "EUR", minQuantity: 25, amount: "4.94", isPrimary: true }, { minQuantity: 50, amount: "4.8", isPrimary: false },
    ]);
    expect(checks.counts).toEqual({ "products without a stock quantity": 1 });
  });

  it("prices the smallest order under the first step the page lists by the step it reaches", () => {
    const prices = modelOf({ articles: [article({ min_quantity: 30 })] })?.variants[0]?.prices;
    expect(prices?.map((price) => [price.minQuantity, price.amount])).toEqual([[30, "4.94"], [50, "4.8"]]);
  });

  it("tells by the choice of print colours whether the price of a product sold with printing only holds it", () => {
    const checks = new Checks();
    const terms = (data: Record<string, unknown>) => modelOf(data, checks)?.attributes.priceTerms;
    expect(terms({ is_print_only: true, print_methods: [method(1), method(2)] })).toBe("unprinted-print-required");
    expect(terms({ is_print_only: true, print_methods: [method(null), method(null)] })).toBe("printed-net");
    expect(terms({ is_print_only: true, print_methods: [] })).toBe("print-unknown-net");
    expect(terms({ is_print_only: null })).toBe("print-unknown-net");
    // The field renamed: every method would look the same, a price with the printing in it
    expect(terms({ is_print_only: true, print_methods: [{ name: "Siebdruck 1-farbig" }, { name: "Siebdruck 2-farbig" }] })).toBe("print-unknown-net");
    expect(checks.counts).toMatchObject({
      "products sold with printing only, paid on top": 1, "products sold with printing only, which their price holds": 1,
      "products that do not say whether their price holds the printing": 3,
    });
  });

  it("names a way of printing by its own name where the site gives no technique", () => {
    expect(modelOf({ print_methods: [method(1), method(1, null)] })?.printing)
      .toMatchObject({ techniques: ["Siebdruck", "Siebdruck 1-farbig"] });
  });

  it("keeps one photo of a picture uploaded again for another article, tied to both", () => {
    const detail = "a".repeat(64);
    const model = modelOf({ images: [photo("black"), photo(detail), photo("red"), photo(`${detail}_1`), photo("red-2")] });
    expect(model?.photos.map((each) => [each.url, each.variantLinks])).toEqual([
      [photo("black"), [{ sku: "44-MO1234-03", position: 0 }]],
      [photo(detail), [{ sku: "44-MO1234-03", position: 1 }, { sku: "44-MO1234-05", position: 1 }]],
      [photo("red"), [{ sku: "44-MO1234-05", position: 0 }]], [photo("red-2"), [{ sku: "44-MO1234-05", position: 2 }]],
    ]);
  });

  it("takes the article's part and a repeat out of the name", () => {
    const nameOf = (name: string, articles = [article()]) => modelOf({ name, articles })?.name.de;
    expect(nameOf("Flasche Beispiel - Schwarz")).toBe("Flasche Beispiel");
    expect(nameOf("Flasche Beispiel - schwarz, Standardoption")).toBe("Flasche Beispiel");
    expect(nameOf("Kalender Beispiel, Kalender Beispiel - A4")).toBe("Kalender Beispiel - A4");
    // Another word that only begins so
    expect(nameOf("Tasche, Taschenanhänger")).toBe("Tasche, Taschenanhänger");
    // The colour of one of two articles is part of the product's name
    expect(nameOf("Flasche Beispiel - schwarz", [article(), article(red)])).toBe("Flasche Beispiel - schwarz");
  });

  it("reads sides with labels and a volume, and leaves any other text as written", () => {
    const dimensions = (written: string) => modelOf({ dimensions: written })?.dimensions;
    expect(dimensions("L: 170 B: 130 H: 60 mm")).toBe("170 x 130 x 60 mm");
    expect(dimensions("H: 146 mm Ø 11 mm")).toBe("146 x ø 11 mm");
    expect(dimensions("H: 14 cm Ø 11 mm")).toBe("H: 14 cm Ø 11 mm");
    expect(dimensions("ca. 10 x 5 cm")).toBe("ca. 10 x 5 cm");
    expect(dimensions("80 mm x 60 mm")).toBe("80 x 60 mm");
    // Without its unit the first side would be read in the other one's
    for (const written of ["10 mm x 5 cm", "80 mm x 60 mm x 1,2 cm", "200 mm x 100 x 5"]) expect(dimensions(written)).toBe(written);
    const checks = new Checks();
    const volume = (value: string) => modelOf({ properties: [{ name: "Volumen", value }] }, checks)?.specFields?.volume;
    expect(volume("0.5")).toBe("0.5 l");
    // The box of many
    expect(volume("0.025 M3")).toBeNull();
    expect(checks.counts).not.toHaveProperty("unreadable volumes");
    expect(volume("0,5 Liter")).toBeNull();
    expect(checks.counts).toMatchObject({ "unreadable volumes": 1 });
  });

  it("gives no weight where the sizes weigh differently", () => {
    expect(modelOf({ articles: [article({ size: "s" }), article({ ...red, size: "xl", weight_kg: "0.3" })] }))
      .toMatchObject({ weightGrams: null, variants: [{ size: "s" }, { size: "xl" }] });
  });

  it("counts what an article does not say, a supplier we do not import and letters broken on the site", () => {
    const checks = new Checks();
    const model = modelOf({
      sku: null, name: "TaschenschirmhÃ¼lle", articles: [article({ article_number: "17-LT1", ean: null, color: null }), article({ article_number: null }), article({ article_number: "17-LT1" })],
      stock: [{ article_number: "17-LT1", quantity: 5, incoming: [{ quantity: 10, expected_on: null }] }],
    }, checks);
    expect(model).toMatchObject({ code: "70001", name: { de: "TaschenschirmhÃ¼lle" }, variants: [{ sku: "17-LT1", color: {}, attributes: {} }] });
    expect(checks.counts).toMatchObject({
      "products without the shop's number": 1, "texts with broken letters on the site": 1, "articles without article_number": 1, "articles with a repeated article_number": 1,
      "articles without a colour": 1, "articles without an EAN": 1, "supplier's codes of suppliers we do not import": 1,
    });
  });

  it("keeps both pages of one shop number while the service still has the old one", () => {
    const madeAgain = { ...page(), externalId: "70002" };
    for (const items of [[page(), madeAgain], [madeAgain, page()]]) {
      const { models, checks } = normalizeItems(items, competitorGModel);
      expect(Object.fromEntries(models.map((model) => [model.externalId, [model.code, model.variants[0]?.sku]]))).toEqual({
        "70001": ["44-MO1234-C", "44-MO1234-03"], "70002": ["44-MO1234-C#70002", "44-MO1234-03#44-MO1234-C#70002"],
      });
      expect(checks).toMatchObject({ "pages with another page's number, kept with the service's number": 1 });
    }
  });

  it("counts a field the record no longer has", () => {
    const checks = new Checks();
    modelOf({ dimensions: undefined, print_positions: undefined, articles: [article({ weight_kg: undefined })], stock: [{ article_number: "44-MO1234-03", quantity: 5 }] }, checks);
    expect(checks.counts).toEqual({
      "products without the field dimensions": 1, "products without the field print_positions": 1, "articles without the field weight_kg": 1,
      "stock rows without the field incoming": 1,
    });
  });

  it("leaves out a product with nothing to order, and one without a name", () => {
    const checks = new Checks();
    expect(modelOf({ articles: [] }, checks)).toBeNull();
    expect(modelOf({ name: " " }, checks)).toBeNull();
    // A field of another shape is not a product without articles
    expect(modelOf({ articles: undefined }, checks)).toBeNull();
    expect(checks.counts).toEqual({
      "products the shop shows and does not sell, without an article": 1, "products without a name": 1, "products without a list of articles": 1,
    });
  });
});
