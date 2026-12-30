import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorCModel } from "./competitor-c.js";
import type { ScrapedItem } from "./scraper-api.js";

const photo = (name: string): string => `https://shop-c.example/media/${name}.jpg`;

const article = (data: Record<string, unknown> = {}) => ({
  article_number: "900.100001", name: "Flasche Beispiel schwarz", ean: "4000000000013", color: "schwarz", options: [],
  image_url: photo("black"), min_quantity: 25, min_quantity_printed: 50, is_print_only: false, base_price: "4.94",
  price_tiers: [{ quantity: 25, price: "4.94" }, { quantity: 50, price: "4.8" }, { quantity: 100, price: "4.74" }],
  sample_price: "4.7", vat_rate_percent: 19, ...data,
});
const red = { article_number: "900.100002", name: "Flasche Beispiel rot", ean: "4000000000020", color: "rot", image_url: photo("red") };

// Shaped like the service's record of the source as of 2026-12-28; the site, codes and prices made up
const page = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "50001", url: "https://shop-c.example/flasche.html", missingSince: null, lastSeenAt: "2026-12-26T09:00:00.000Z",
  data: {
    product_id: "50001", sku: "900.10000-B", article_number: "900.100001", name: "Flasche Beispiel", short_description: "Eine Flasche.",
    description: "Hält 5 Stunden heiß.", country_of_origin: "China", brand: "Beispielmarke", material: "Edelstahl", badges: ["Express"],
    categories: [{ name: "Trinkflaschen", url: "https://shop-c.example/t" }, { name: "Isolierflaschen", url: "https://shop-c.example/i" }],
    properties: [{ name: "Höhe", value: "25.5 cm" }, { name: "Durchmesser", value: "ø 7,3 cm" }, { name: "Kapazität", value: "530 ml" },
      { name: "Gewicht (netto)", value: "270 g" }, { name: "Grammatur", value: "160 g/m²" }],
    documents: [], images: [photo("black"), photo("black-2"), photo("red"), photo("red-2")], currency: "EUR",
    variants: [article(), article(red)], unavailable_articles: [],
    charges: [
      { article_number: "P1", name: "Lasergravur", kind: "print", charged_per: "piece", base_price: "0.90", price_tiers: [], vat_rate_percent: 19 },
      { article_number: "S1", name: "Einrichtung", kind: "setup", charged_per: "order", base_price: "35", price_tiers: [], vat_rate_percent: 19 },
    ],
    print_layouts: [{ articles: ["900.100001"], positions: [{ code: "1", name: "Vorderseite", methods: [{ article_number: "P1", extra_charges: ["S1"] }] }] }],
    stock: [{ article_number: "900.100001", quantity: 120, is_available_at_once: false },
      { article_number: "900.100002", quantity: null, is_available_at_once: true }],
    ...data,
  },
});

const pricesFor = (data: Record<string, unknown>, checks = new Checks()) =>
  competitorCModel(page({ variants: [article(data)] }), checks)?.variants[0]?.prices.map((price) => [price.minQuantity, price.amount, price.isPrimary]);

describe("competitorCModel", () => {
  it("makes a variant of each article with its own EAN, stock and scale without printing", () => {
    const checks = new Checks();
    const model = competitorCModel(page(), checks);
    expect(model).toMatchObject({
      code: "50001", name: { de: "Flasche Beispiel" }, category: { de: ["Trinkflaschen", "Isolierflaschen"] }, material: { de: "Edelstahl" },
      brand: "Beispielmarke", dimensions: "25.5 cm x ø 7,3 cm", weightGrams: "270", specFields: { volume: "530 ml", gsm: "160 g/m²" },
      // The charges' prices stay in the raw record
      printing: { techniques: ["Lasergravur"], positions: ["Vorderseite"] },
      attributes: { priceTerms: "unprinted-net", modelNumber: "900.10000-B", articleNumber: "900.100001", subtitle: "Eine Flasche." },
    });
    expect(model?.variants).toMatchObject([
      { sku: "900.100001", ean: "4000000000013", color: { de: "schwarz" }, size: null, attributes: {}, stock: { inStock: 120 } },
      { sku: "900.100002", ean: "4000000000020", color: { de: "rot" }, stock: null },
    ]);
    expect(model?.variants[0]?.prices).toMatchObject([
      { kind: "catalog", currency: "EUR", minQuantity: 25, amount: "4.94", isPrimary: true },
      { minQuantity: 50, amount: "4.8", isPrimary: false }, { minQuantity: 100, amount: "4.74", isPrimary: false },
    ]);
    // "SOFORT": there now, with no number
    expect(checks.counts).toEqual({ "articles in stock without a quantity": 1 });
  });

  it("prices the smallest order by the highest step it reaches, else by the base price", () => {
    // Steps the shop refuses are left out, the last of them is what the smallest order costs
    expect(pricesFor({ min_quantity: 250, price_tiers: [{ quantity: 100, price: "4.02" }, { quantity: 50, price: "4.48" }, { quantity: 500, price: "3.7" }] }))
      .toEqual([[250, "4.02", true], [500, "3.7", false]]);
    expect(pricesFor({ min_quantity: 1, base_price: "9.90", price_tiers: [{ quantity: 10, price: "9.10" }] }))
      .toEqual([[1, "9.90", true], [10, "9.10", false]]);
    // Under the first step the shop asks the base price even where the step costs more
    expect(pricesFor({ min_quantity: 48, base_price: "1.06", price_tiers: [{ quantity: 55, price: "1.59" }] }))
      .toEqual([[48, "1.06", true], [55, "1.59", false]]);
    expect(pricesFor({ min_quantity: 5, base_price: "9.90", price_tiers: [] })).toEqual([[5, "9.90", true]]);
  });

  it("gives no price without the smallest order, and counts it", () => {
    const checks = new Checks();
    expect(pricesFor({ min_quantity: null }, checks)).toEqual([]);
    expect(checks.counts).toMatchObject({ "articles without a minimum quantity": 1, "products without a price": 1 });
    expect(pricesFor({ price_tiers: null }, checks)).toEqual([]);
    expect(checks.counts).toMatchObject({ "articles without a list of price tiers": 1 });
    // The next step stays the primary price then
    expect(pricesFor({ min_quantity: 10, base_price: null }, checks)?.[0]).toEqual([25, "4.94", true]);
    expect(checks.counts).toMatchObject({ "articles without a price for their smallest order": 1 });
  });

  it("says that a product is sold with printing only when every article is", () => {
    const checks = new Checks();
    const terms = (first: boolean, second: boolean) => competitorCModel(page({
      variants: [article({ is_print_only: first }), article({ ...red, is_print_only: second })],
    }), checks)?.attributes.priceTerms;
    expect(terms(true, true)).toBe("unprinted-print-required");
    expect(terms(true, false)).toBe("unprinted-net");
    expect(checks.counts).toMatchObject({ "products sold with printing only": 1, "products with some articles sold with printing only": 1 });
  });

  it("ties each photo to the article whose photos it stands among, one not sold to none", () => {
    const model = competitorCModel(page({
      images: [photo("black"), photo("black-2"), photo("blue"), photo("blue-2"), photo("red"), photo("red-2")],
      unavailable_articles: [{ article_number: "900.100003", name: "blau", ean: null, color: "blau", image_url: photo("blue") }],
    }), new Checks());
    expect(model?.photos.map((each) => [each.position, each.variantLinks])).toEqual([
      [0, [{ sku: "900.100001", position: 0 }]], [1, [{ sku: "900.100001", position: 1 }]], [2, []], [3, []],
      [4, [{ sku: "900.100002", position: 0 }]], [5, [{ sku: "900.100002", position: 1 }]],
    ]);
  });

  it("finds an article's photo in the gallery by its file, whatever folder of resized copies the link names", () => {
    const checks = new Checks();
    const resized = (name: string, folder = "0123456789abcdef0123456789abcdef") => `https://shop-c.example/media/cache/${folder}/${name}.jpg`;
    const model = competitorCModel(page({
      images: [resized("black"), resized("black-2"), resized("blue"), resized("red")],
      unavailable_articles: [{ article_number: "900.100003", name: "blau", ean: null, color: "blau", image_url: photo("blue") }],
    }), checks);
    expect(model?.photos.map((each) => [each.url, each.variantLinks.map((link) => link.sku)])).toEqual([
      [resized("black"), ["900.100001"]], [resized("black-2"), ["900.100001"]], [resized("blue"), []], [resized("red"), ["900.100002"]],
    ]);
    expect(checks.counts).not.toHaveProperty("articles whose photo is not in the gallery");
    // Another folder is another place of the shop, not a copy
    competitorCModel(page({ images: [resized("black", "summer"), photo("red")] }), checks);
    expect(checks.counts).toMatchObject({ "articles whose photo is not in the gallery": 1 });
  });

  it("ties photos before the first article's to the article the page opens with, and one shared by sizes to each", () => {
    const sized = (sku: string, size: string) => article({ article_number: sku, options: [{ label: "Konfektionsgröße", value: size }, { label: "Motiv", value: "A" }] });
    const model = competitorCModel(page({ images: [photo("mood"), photo("black")], variants: [sized("900.100001", "S"), sized("900.100002", "M")] }), new Checks());
    expect(model?.photos.map((each) => each.variantLinks)).toEqual([
      [{ sku: "900.100001", position: 0 }], [{ sku: "900.100001", position: 1 }, { sku: "900.100002", position: 0 }],
    ]);
    expect(model?.variants).toMatchObject([
      { size: "S", attributes: { options: [{ label: "Motiv", value: "A" }] } }, { size: "M" },
    ]);
  });

  it("ties a size without a photo of its own to its colour's, and counts a colour without any", () => {
    const checks = new Checks();
    const sized = (sku: string, size: string, colour: string, image: string | null) => article({
      article_number: sku, color: colour, options: [{ label: "Konfektionsgröße", value: size }], image_url: image,
    });
    const model = competitorCModel(page({ images: [photo("black"), photo("red")], variants: [
      sized("900.100001", "S", "schwarz", photo("black")), sized("900.100002", "M", "schwarz", null),
      sized("900.100003", "S", "rot", photo("red")), sized("900.100004", "S", "blau", null),
    ] }), checks);
    expect(model?.photos.map((each) => each.variantLinks.map((link) => link.sku)))
      .toEqual([["900.100001", "900.100002"], ["900.100003"]]);
    expect(checks.counts).toMatchObject({ "articles without a photo of their own": 1 });
    competitorCModel(page({ variants: [article({ image_url: photo("black?w=300") })] }), checks);
    expect(checks.counts).toMatchObject({ "articles whose photo is not in the gallery": 1 });
  });

  it("leaves out a product with nothing to order, and one without a name", () => {
    const checks = new Checks();
    expect(competitorCModel(page({ variants: [], charges: [], print_layouts: [], stock: [] }), checks)).toBeNull();
    expect(competitorCModel(page({ name: " " }), checks)).toBeNull();
    expect(checks.counts).toEqual({ "products the shop shows and does not sell, without an article": 1, "products without a name": 1 });
    // A field of another shape is not a product without articles
    competitorCModel(page({ variants: undefined }), checks);
    expect(checks.counts).toMatchObject({ "products without a list of articles": 1 });
  });

  it("keeps a product without photos and counts it", () => {
    const checks = new Checks();
    expect(competitorCModel(page({ images: [], variants: [article({ image_url: null })] }), checks)?.photos).toEqual([]);
    expect(checks.counts).toEqual({ "products without photos": 1 });
  });
});
