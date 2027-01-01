import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorAModel, splitColours } from "./competitor-a.js";
import { competitorBModel } from "./competitor-b.js";
import { normalizeItems, pageAttributes, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";
import { supplierRef } from "./supplier-codes.js";

// Records shaped like the service's feed of each source: competitor-a's in its schema of 2026-12-01 (the product schema
// of the service's docs/openapi.json: a scale without estimated prices, the calculator's prices of the quantities),
// competitor-b's as of 2026-11-16; sites, codes and prices made up
const pageA = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "100001", url: "https://shop-a.example/kugelschreiber-ibiza-100001", missingSince: null,
  lastSeenAt: "2026-11-15T10:00:00.000Z",
  data: {
    page_id: "100001", article_number: "200001", sku: "MID::AR1253", mpn: "MID::AR1253",
    name: "Kugelschreiber 'Ibiza' aus Kunststoff Schwarz", title: "Kugelschreiber | ABS | Schwarz",
    description: "Ein Kugelschreiber.", categories: [{ name: "Kugelschreiber", url: "https://shop-a.example/k" },
      { name: "Business", url: "https://shop-a.example/k/b" }],
    price: "0.74", currency: "EUR", price_quantity: 250, min_quantity: 25,
    quantity_steps: [{ quantity: 25, discount_percent: null }, { quantity: 250, discount_percent: 22 }],
    quantity_prices: [
      { quantity: 25, unit_price: "0.95", total: "23.75", item_unit_price: "0.40", item_total: "10.00", print_total: "13.75",
        shipping_total: "0.00" },
      { quantity: 250, unit_price: "0.74", total: "185.00", item_unit_price: "0.33", item_total: "82.50",
        print_total: "102.50", shipping_total: "0.00" },
    ],
    availability: "InStock", handling_days_min: 5, handling_days_max: 10, transit_days_min: 1, transit_days_max: 2,
    production_days: null,
    colors: [
      { article_id: "200001", name: "Kugelschreiber 'Ibiza' aus Kunststoff Schwarz", image_url: "https://img.shop-a.example/s.webp" },
      { article_id: "200002", name: "Kugelschreiber 'Ibiza' aus Kunststoff Kobaltblau", image_url: "https://img.shop-a.example/b.webp" },
    ],
    print_techniques: ["Tampondruck"], print_color_options: ["1 Farbe"], print_positions: ["Clip"],
    properties: [{ name: "Gewicht", value: "14 grams" }, { name: "Länge", value: "14 cm." }, { name: "Breite", value: "1 cm." }],
    images: ["https://img.shop-a.example/1.webp", "https://img.shop-a.example/2.webp", "http://img.shop-a.example/3.webp"],
    ...data,
  },
});

const pageB = (data: Record<string, unknown> = {}): ScrapedItem => ({
  externalId: "300001", url: "https://shop-b.example/esteban", missingSince: null, lastSeenAt: "2026-11-16T08:00:00.000Z",
  data: {
    product_id: "300001", sku: "090-13339", article_number: "090-1333902", ean: "4045133390204",
    name: "Kugelschreiber ESTEBAN", description: "Aus Metall.", categories: [{ name: "Schnell lieferbar", url: "https://shop-b.example/f" }],
    currency: "EUR", min_quantity: 400,
    price_tiers: [{ quantity: 850, price: "0.24", price_with_tax: "0.29" }, { quantity: 400, price: "0.26", price_with_tax: "0.31" },
      { quantity: 850, price: "0.25", price_with_tax: "0.30" }],
    sample_price: null, availability: "InStock", stock_quantity: 72833, delivery_days_printed: 12,
    delivery_days_unprinted: 5,
    variant_options: [{ code: "color", label: "Farbe", values: [{ option_id: "189", name: "anthrazit", image_url: null },
      { option_id: "190", name: "blau", image_url: null }] }],
    print_options: ["Tampondruck"], print_positions: [],
    properties: [{ name: "Material", value: "Metall" }, { name: "Marke", value: "empty" }, { name: "Farbe", value: "burgund" },
      { name: "Abmessungen", value: "ø 1 x 13,6 cm" }, { name: "Gewicht", value: "ca. 17 g" }],
    documents: [], images: ["https://shop-b.example/media/1.jpg"],
    ...data,
  },
});

describe("supplierRef", () => {
  it("reads each competitor's form of a supplier's code, ours or not", () => {
    expect(supplierRef("competitor-a", "MID::AR1253")).toEqual({ prefix: "MID", source: "midocean", code: "AR1253" });
    expect(supplierRef("competitor-a", "INS::56-1102166")).toEqual({ prefix: "INS", source: "inspirion", code: "56-1102166" });
    expect(supplierRef("competitor-b", "036-MO6150")).toEqual({ prefix: "036", source: "midocean", code: "MO6150" });
    expect(supplierRef("competitor-b", "064-P436.83")).toEqual({ prefix: "064", source: "axpol", code: "P436.83" });
    expect(supplierRef("competitor-a", "PFC::210438")).toEqual({ prefix: "PFC", source: "pfconcept", code: "210438" });
    expect(supplierRef("competitor-b", "617-91234")).toEqual({ prefix: "617", source: "stricker", code: "91234" });
    expect(supplierRef("competitor-a", "TOP::LT91234")).toEqual({ prefix: "TOP", source: null, code: "LT91234" });
    expect(supplierRef("competitor-a", "constructor::1")).toEqual({ prefix: "constructor", source: null, code: "1" });
    for (const sku of ["FLQ02FLQ020002", "::AR1253", "MID::", "036MO6150"]) {
      expect(supplierRef(sku.includes(":") ? "competitor-a" : "competitor-b", sku)).toBeNull();
    }
  });
});

describe("splitColours", () => {
  it("takes the words all names share as the model's name, the rest as each colour", () => {
    expect(splitColours(["Schirm 'Duett' Grün", "Schirm 'Duett' Rot", "Schirm 'Duett' Hell Gelb"]))
      .toEqual({ name: "Schirm 'Duett'", colours: ["Grün", "Rot", "Hell Gelb"] });
  });

  it("says nothing of one name, a missing one or names with nothing in common", () => {
    expect(splitColours(["Schirm Grün"])).toEqual({ name: null, colours: [null] });
    expect(splitColours(["Schirm Grün", null])).toEqual({ name: null, colours: [null, null] });
    expect(splitColours(["Tasse Rot", "Becher Rot"])).toEqual({ name: null, colours: [null, null] });
    expect(splitColours(["Schirm", "Schirm Rot"])).toEqual({ name: null, colours: [null, null] });
  });
});

describe("competitorAModel", () => {
  it("makes a variant of each colour with the page's one price, photos of the opening one, the supplier named", () => {
    const checks = new Checks();
    const model = competitorAModel(pageA(), checks);
    expect(model).toMatchObject({
      code: "100001", name: { de: "Kugelschreiber 'Ibiza' aus Kunststoff" }, description: { de: "Ein Kugelschreiber." },
      category: { de: ["Kugelschreiber", "Business"] }, dimensions: "14 cm. x 1 cm.", weightGrams: "14", printTechniques: [],
      attributes: { pageUrl: "https://shop-a.example/kugelschreiber-ibiza-100001", seenAt: "2026-11-15T10:00:00.000Z",
        supplierSku: "MID::AR1253",
        supplierRef: { source: "midocean", code: "AR1253" }, priceQuantity: 250 },
    });
    expect(model?.variants.map((variant) => [variant.sku, variant.color, variant.prices])).toEqual([
      ["200001", { de: "Schwarz" }, [{ kind: "catalog", currency: "EUR", minQuantity: 250, amount: "0.74", isPrimary: true, validUntil: null }]],
      ["200002", { de: "Kobaltblau" }, [{ kind: "catalog", currency: "EUR", minQuantity: 250, amount: "0.74", isPrimary: true, validUntil: null }]],
    ]);
    expect(model?.photos.map((photo) => [photo.url, photo.variantLinks])).toEqual([
      ["https://img.shop-a.example/1.webp", [{ sku: "200001", position: 0 }]],
      ["https://img.shop-a.example/2.webp", [{ sku: "200001", position: 1 }]],
    ]);
    expect(checks.counts).toEqual({ "photo links that are not https or repeat": 1 });
  });

  it("keeps a product without a price, adds the opening article missing from the colours, counts what it leaves", () => {
    const checks = new Checks();
    const model = competitorAModel(pageA({ price: null, currency: null, price_quantity: null, colors: [], sku: "TOP::LT91234" }), checks);
    expect(model?.name).toEqual({ de: "Kugelschreiber 'Ibiza' aus Kunststoff Schwarz" });
    expect(model?.variants).toMatchObject([{ sku: "200001", color: {}, prices: [] }]);
    expect(model?.attributes).not.toHaveProperty("supplierRef");
    expect(checks.counts).toMatchObject({
      "products without a price": 1, "pages whose own article is not among its colours": 1,
      "supplier's codes of suppliers we do not import": 1,
    });
    expect(competitorAModel(pageA({ name: " " }), checks)).toBeNull();
    expect(checks.counts["products without a name"]).toBe(1);
  });
});

describe("competitorAModel prices", () => {
  it("takes the page's price as primary, keeps the scale as given and leaves the calculator's prices out", () => {
    const checks = new Checks();
    const model = competitorAModel(pageA(), checks);
    const primary = { kind: "catalog", currency: "EUR", minQuantity: 250, amount: "0.74", isPrimary: true, validUntil: null };
    expect(model?.variants.map((variant) => variant.prices)).toEqual([[primary], [primary]]);
    expect(model?.attributes).toMatchObject({
      priceQuantity: 250, quantitySteps: [{ quantity: 25, discount_percent: null }, { quantity: 250, discount_percent: 22 }],
    });
    expect(JSON.stringify(model)).not.toMatch(/quantity_prices|unit_price|_total|estimated/);
    expect(checks.counts).toEqual({ "photo links that are not https or repeat": 1 });
    // A record the service kept from before the calculator's prices has no quantity_prices at all
    expect(competitorAModel(pageA({ quantity_prices: undefined }), new Checks())).toEqual(model);
  });

  it("leaves out a price whose quantity is blank, and counts it", () => {
    const checks = new Checks();
    const model = competitorAModel(pageA({ price_quantity: "" }), checks);
    expect(model?.variants.every((variant) => !variant.prices.length)).toBe(true);
    expect(checks.counts).toMatchObject({ "prices left out for want of their quantity": 1 });
  });
});

describe("competitorBModel", () => {
  it("makes the opening variant with its EAN, stock and scale, the other colours as names", () => {
    const checks = new Checks();
    const model = competitorBModel(pageB(), checks);
    expect(model).toMatchObject({
      code: "300001", name: { de: "Kugelschreiber ESTEBAN" }, material: { de: "Metall" }, brand: null,
      dimensions: "ø 1 x 13,6 cm", weightGrams: "17", specFields: { volume: null, texts: [] },
      attributes: { supplierRef: { source: "macma", code: "13339" }, colours: ["anthrazit", "blau"] },
    });
    // A record saved before the service told whether the scale holds the printing
    expect(model?.attributes).toMatchObject({ priceTerms: "print-unknown-net", deliveryDays: { printed: 12, unprinted: 5 } });
    expect(model?.variants).toMatchObject([{
      sku: "090-1333902", ean: "4045133390204", color: { de: "burgund" }, stock: { inStock: 72833 },
      prices: [
        { kind: "catalog", minQuantity: 400, amount: "0.26", isPrimary: true },
        { kind: "catalog", minQuantity: 850, amount: "0.24", isPrimary: false },
      ],
    }]);
    expect(checks.counts).toEqual({
      "price tiers with a repeated quantity, the first taken": 1, "products that do not say whether their price holds the printing": 1,
    });
  });

  it("keeps a product whose stock the site does not count, without a stock row", () => {
    const checks = new Checks();
    const model = competitorBModel(pageB({ stock_quantity: null }), checks);
    expect(model?.variants[0]?.stock).toBeNull();
    expect(checks.counts).toMatchObject({ "products without a stock quantity": 1 });
  });

  it("takes the site's 100 000 000 pieces for an unknown stock, and a large real one as it is", () => {
    const checks = new Checks();
    const stock = (quantity: number) => competitorBModel(pageB({ stock_quantity: quantity }), checks)?.variants[0]?.stock;
    expect(stock(100_000_000)).toBeNull();
    expect(checks.counts).toMatchObject({ "stock quantities that stand for an uncounted stock": 1 });
    expect(stock(1_405_636)).toMatchObject({ inStock: 1_405_636 });
  });

  it("says whether the scale holds the printing, and keeps the day the shop delivers from when it names no days", () => {
    const attributes = (data: Record<string, unknown>) => competitorBModel(pageB(data), new Checks())?.attributes;
    expect(attributes({ price_includes_print: true })).toMatchObject({ priceTerms: "printed-net" });
    expect(attributes({ price_includes_print: false })).toMatchObject({ priceTerms: "unprinted-net" });
    expect(attributes({ price_includes_print: null })).toMatchObject({ priceTerms: "print-unknown-net" });
    expect(attributes({
      delivery_days_printed: null, delivery_days_unprinted: null, delivery_from_printed: "2027-01-08", delivery_from_unprinted: "2027-01-04",
    })).toMatchObject({
      deliveryDays: { printed: null, unprinted: null }, deliveryFrom: { printed: "2027-01-08", unprinted: "2027-01-04" },
    });
  });

  it("takes an EAN only as a GTIN the matching reads, never a placeholder of zeros", () => {
    const checks = new Checks();
    const eanOf = (ean: string | null) => competitorBModel(pageB({ ean }), checks)?.variants[0]?.ean;
    expect([eanOf("123456789012"), eanOf("0000000000000"), eanOf("40451333"), eanOf(null)]).toEqual(["123456789012", null, null, null]);
    expect(checks.counts).toMatchObject({ "unreadable EANs": 2 });
  });

  it("keeps a product whose page has no photo", () => {
    const checks = new Checks();
    expect(competitorBModel(pageB({ images: [] }), checks)?.photos).toEqual([]);
    expect(checks.counts).not.toHaveProperty("photo links that are not https or repeat");
  });
});

describe("weightGrams", () => {
  it("reads grams and kilograms, about or not, and counts anything else", () => {
    const checks = new Checks();
    expect(["14 grams", "17 g", "0,016 kg", "ca. 25,5 g"].map((text) => weightGrams(text, checks, "x"))).toEqual(["14", "17", "16", "25.5"]);
    expect(weightGrams("abhängig vom Inhalt", checks, "x")).toBeNull();
    expect(weightGrams(undefined, checks, "x")).toBeNull();
    expect(checks.counts).toEqual({ "unreadable weights": 1 });
  });
});

describe("normalizeItems", () => {
  it("leaves out the records the service no longer finds, so a complete import marks them inactive", () => {
    const gone = { ...pageA(), externalId: "2", missingSince: "2026-11-20T00:00:00Z" };
    const catalog = normalizeItems([pageA(), gone], competitorAModel);
    expect(catalog.models.map((model) => model.code)).toEqual(["100001"]);
    // The record as the bytes of its JSON, out of the heap until its write
    expect(catalog.raw.map((raw) => ({ ...raw, payload: JSON.parse(String(raw.payload)) as unknown })))
      .toEqual([{ feed: "items", externalId: "100001", payload: { url: pageA().url, data: pageA().data } }]);
    expect(catalog.fetched).toEqual({ items: 2 });
    expect(catalog.checks).toMatchObject({ "records the service no longer finds": 1 });
  });

  it("gives an article two pages open with to the first page number, whatever the feed's order", () => {
    const other = { ...pageB({ product_id: "300000" }), externalId: "300000" };
    const skus = (items: ScrapedItem[]) => {
      const catalog = normalizeItems(items, competitorBModel);
      return {
        skus: Object.fromEntries(catalog.models.map((model) => [model.code, model.variants[0]?.sku])),
        links: catalog.models.map((model) => model.photos[0]?.variantLinks[0]?.sku === model.variants[0]?.sku),
        shared: catalog.checks["articles of another page too, kept with the page's number"],
      };
    };
    const expected = { skus: { "300000": "090-1333902", "300001": "090-1333902#300001" }, links: [true, true], shared: 1 };
    expect(skus([pageB(), other])).toEqual(expected);
    expect(skus([other, pageB()])).toEqual(expected);
  });
});

describe("pageAttributes", () => {
  it("keeps an https page link and the day the service saw the page", () => {
    const checks = new Checks();
    expect(pageAttributes(pageA(), checks)).toEqual({
      pageUrl: "https://shop-a.example/kugelschreiber-ibiza-100001", seenAt: "2026-11-15T10:00:00.000Z",
    });
    expect(checks.counts).toEqual({});
  });

  it("drops a link that names a user before its host, and counts what is missing", () => {
    const checks = new Checks();
    expect(pageAttributes({ ...pageA(), url: "https://shop-a.example@elsewhere.example/p", lastSeenAt: null }, checks))
      .toEqual({ pageUrl: null, seenAt: null });
    expect(checks.counts).toEqual({
      "products without an https page link": 1, "products without the date the service saw them": 1,
    });
  });
});
