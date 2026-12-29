import { describe, expect, it } from "vitest";
import { Checks } from "../suppliers/checks.js";
import { competitorFModel, perPiece } from "./competitor-f.js";
import type { ScrapedItem } from "./scraper-api.js";

const photo = (name: string): string => `https://shop-f.example/$SHOP/media/${name}.jpg`;

const order = (data: Record<string, unknown> = {}): Record<string, unknown> => ({
  code: "AEG01234904...25", quantity: 25, base_price: "362.26", surcharges_total: "0.00", delivery: "0.00", total: "362.26",
  picks: [
    { name: "Produktfarbe", option: "blau" }, { name: "Druckfarbe", option: "eine Sonderfarbe" },
    { name: "Produktionszeit", option: "4 Arbeitstage" },
  ],
  ...data,
});

const surcharge = (key: string, name: string, prices: Record<string, string>): Record<string, unknown> => ({
  key, name, parent: null, options: Object.entries(prices).map(([option, price]) => ({ name: option, code: option, price })),
});

// Shaped like the service's record of the source as of 2026-12-29; the site, codes and prices made up
const page = (data: Record<string, unknown> = {}, externalId = "AEG01234"): ScrapedItem => ({
  externalId, url: "https://shop-f.example/p/rucksack-beispiel", missingSince: null, lastSeenAt: "2026-12-25T14:00:00.000Z",
  data: {
    product_number: externalId, name: "Rucksack Beispiel", title: "Rucksack Beispiel", brand: "Shop F", description: null, highlights: [],
    categories: [{ name: "Werbeartikel", url: "https://shop-f.example/k/w" }, { name: "Taschen", url: "https://shop-f.example/k/t" }],
    details: [
      "Vorderseite zweifarbig bedruckt, Rückseite unbedruckt (2/0)", "Rucksack mit Laptopfach",
      "Bitte beachten Sie, dass die dargestellten Farben auf dem Bildschirm abweichen können",
      "Material: Polyester", "Größe: B 30 x H 42,5 cm", "Füllmenge: 500 ml", "Verarbeitung: Siebdruck", "Druckstand: vorne",
    ],
    properties: [
      { name: "Material", value: "Polyester" }, { name: "Größe", value: "B 30 x H 42,5 cm" }, { name: "Füllmenge", value: "500 ml" },
      { name: "Verarbeitung", value: "Siebdruck" }, { name: "Druckstand", value: "vorne" },
    ],
    images: [photo("blau-1"), photo("blau-2"), photo("rot-1"), photo("rot-2"), photo("detail")],
    color_images: [
      { color_code: "#0000ff", url: photo("blau-1") }, { color_code: "#0000ff", url: photo("blau-2") },
      { color_code: "#ff0000", url: photo("rot-1") }, { color_code: "#ff0000", url: photo("rot-2") },
    ],
    choices: [{
      key: "productColor", name: "Produktfarbe",
      options: [{ name: "blau", code: "AEG01234904...25", color_code: "#0000ff" }, { name: "rot", code: "AEG01234905...25", color_code: "#ff0000" }],
    }],
    surcharges: [
      surcharge("printColor", "Druckfarbe", { "eine Sonderfarbe": "0.00", "zwei Sonderfarben": "50.26" }),
      surcharge("productionTime", "Produktionszeit", { "4 Arbeitstage": "0.00" }),
    ],
    free_quantity: { minimum: 25, step: 1 }, free_format: null, currency: "EUR",
    price_tiers: [{ quantity: 25, total: "362.26" }, { quantity: 300, total: "3658.96" }],
    priced_order: order(), sample_price: "10.80", stock: { is_available: true, max_quantity: 500, sold_out: [] }, ...data,
  },
});

const termsOf = (data: Record<string, unknown>, checks = new Checks()): unknown => competitorFModel(page(data), checks)?.attributes.priceTerms;

describe("perPiece", () => {
  it("divides the sum of a run by its quantity, half up to the fourth place", () => {
    expect(perPiece("362.26", 25)).toBe("14.4904");
    expect(perPiece("3658.96", 300)).toBe("12.1965");
    expect(perPiece("100", 3)).toBe("33.3333");
    expect(perPiece("0.05", 1000)).toBe("0.0001");
    expect(perPiece("19.50", 1)).toBe("19.5");
    expect(perPiece("50.00", 25)).toBe("2");
    // Halves a float rounds down
    expect(perPiece("0.57", 8)).toBe("0.0713");
    expect(perPiece("0.03", 200)).toBe("0.0002");
  });
});

describe("competitorFModel", () => {
  it("makes one variant of the choice the page opens with, the price of a piece out of the sum of a run", () => {
    const checks = new Checks();
    const model = competitorFModel(page(), checks);
    expect(model).toMatchObject({
      code: "AEG01234", externalId: null, name: { de: "Rucksack Beispiel" }, category: { de: ["Werbeartikel", "Taschen"] },
      // Neither the properties, which have fields of their own, nor the shop's line on colours
      description: { de: "Rucksack mit Laptopfach" }, material: { de: "Polyester" },
      // The shop's own name is no brand
      brand: null, dimensions: "30 x 42,5 cm", specFields: { volume: "500 ml" },
      printing: { techniques: ["Siebdruck"], positions: ["vorne"], sides: ["Vorderseite zweifarbig bedruckt, Rückseite unbedruckt (2/0)"] },
      attributes: {
        priceTerms: "all-in", supplierRef: { source: "easygifts", code: "1234" }, colours: ["blau", "rot"], quantityStep: 1, maxQuantity: 500,
        delivery: "0.00", pricedChoice: { Produktfarbe: "blau", Druckfarbe: "eine Sonderfarbe", Produktionszeit: "4 Arbeitstage" },
      },
    });
    expect(model?.variants).toMatchObject([{
      sku: "AEG01234", color: { de: "blau" }, stock: null,
      prices: [
        { kind: "catalog", currency: "EUR", minQuantity: 25, amount: "14.4904", isPrimary: true },
        { kind: "catalog", currency: "EUR", minQuantity: 300, amount: "12.1965", isPrimary: false },
      ],
    }]);
    expect(checks.counts).toEqual({});
  });

  it("puts a photo of each colour first, those of no colour as one more", () => {
    const model = competitorFModel(page(), new Checks());
    expect(model?.photos.map(({ url, position }) => [url, position])).toEqual([
      [photo("blau-1"), 0], [photo("rot-1"), 1], [photo("detail"), 2], [photo("blau-2"), 3], [photo("rot-2"), 4],
    ]);
    expect(model?.photos[1]?.variantLinks).toEqual([{ sku: "AEG01234", position: 1 }]);
    // Without photos of a colour the order is the page's
    const plain = competitorFModel(page({ color_images: [] }), new Checks());
    expect(plain?.photos.map(({ url }) => url)).toEqual([photo("blau-1"), photo("blau-2"), photo("rot-1"), photo("rot-2"), photo("detail")]);
  });

  it("joins the description, the highlights and the details", () => {
    const model = competitorFModel(page({ description: "Ein Rucksack.", highlights: ["Leicht", " "] }), new Checks());
    expect(model?.description).toEqual({ de: "Ein Rucksack.\nLeicht\nRucksack mit Laptopfach" });
    expect(competitorFModel(page({ details: ["Material: Polyester"] }), new Checks())?.description).toEqual({});
    // The second line of a name is no property, and a line of a ruled sheet is no printed side
    const details = ["Material: Polyester", "Material: 70 % recycelt", "Innenteil einfarbig kariert (1/1)"];
    expect(competitorFModel(page({ details }), new Checks())?.description).toEqual({ de: "Material: 70 % recycelt\nInnenteil einfarbig kariert (1/1)" });
  });

  it("takes the paper of a print product for its material, and the brand the product names", () => {
    const model = competitorFModel(page({
      properties: [{ name: "Produktmarke", value: "Beispielmarke" }], choices: [{ key: "paperType", name: "Papier", options: [] }],
      priced_order: order({ picks: [{ name: "Papier", option: "170 g/m² Bilderdruckpapier" }] }),
    }, "PCF4A44"), new Checks());
    expect(model).toMatchObject({ material: { de: "170 g/m² Bilderdruckpapier" }, brand: "Beispielmarke", variants: [{ color: {} }] });
    expect(model?.attributes).not.toHaveProperty("supplierRef");
  });

  it("keeps a product without a price, and one the shop takes no order of", () => {
    const checks = new Checks();
    const model = competitorFModel(page({
      price_tiers: [], priced_order: null, free_quantity: null, stock: { is_available: false, max_quantity: 0, sold_out: [] },
    }), checks);
    expect(model).toMatchObject({ attributes: { priceTerms: "print-unknown-net", isAvailable: false, quantityStep: null }, variants: [{ prices: [], color: {} }] });
    expect(checks.counts).toEqual({ "products without a price": 1, "products the shop takes no order of now": 1 });
  });

  it("counts a step whose sum or quantity it cannot read, and never makes a price of it", () => {
    const checks = new Checks();
    const model = competitorFModel(page({
      price_tiers: [
        { quantity: 25, total: "auf Anfrage" }, { quantity: 30, total: 1e-7 }, { quantity: 40, total: { amount: "9.00" } }, { quantity: 50 },
        { quantity: 0, total: "10.00" }, { quantity: 100, total: "50.00" },
      ],
    }), checks);
    expect(model?.variants[0]?.prices).toMatchObject([{ minQuantity: 100, amount: "0.5", isPrimary: true }]);
    expect(checks.counts).toEqual({
      "unreadable price totals": 3, "price tiers without a total": 1, "unreadable price tier quantities": 1,
      "price tiers left out for want of their quantity": 1,
    });
  });

  it("counts the fields the service stopped giving, inside a choice, a surcharge or the order too", () => {
    const checks = new Checks();
    competitorFModel(page({
      images: undefined, details: "Rucksack", choices: [{ key: "productColor", options: [] }], surcharges: [{ options: [] }], stock: {},
      priced_order: order({ delivery: undefined, picks: [{ name: "Produktfarbe" }] }), free_quantity: { minimum: 25 },
    }), checks);
    expect(checks.counts).toEqual({
      "products without the field images": 1, "products whose field details is no list": 1, "choices without the field name": 1,
      "surcharges without the field key": 1, "stock without the field is_available": 1, "stock without the field max_quantity": 1,
      "priced_order without the field delivery": 1, "free_quantity without the field step": 1, "picks without the field option": 1,
      // Not known to be free, so the price does not say it holds the delivery
      "products whose delivery is paid on top": 1,
    });
  });

  it("leaves out a record without a name", () => {
    const checks = new Checks();
    expect(competitorFModel(page({ name: " " }), checks)).toBeNull();
    expect(checks.counts).toEqual({ "products without a name": 1 });
  });
});

describe("the price terms of competitor-f", () => {
  const PAID_FRONT = { "ohne Druck": "0.00", "linke Brust": "37.84" };
  const PAID_BACK = { "ohne Druck": "0.00", "Rückenbereich mittig": "37.84" };
  const sides = (front: Record<string, string>, back: Record<string, string>): Record<string, unknown> => ({
    surcharges: [surcharge("front", "Vorderseite", front), surcharge("back", "Rückseite", back)],
  });

  it("are without printing for clothes whose every printed side is paid on top", () => {
    const checks = new Checks();
    expect(termsOf(sides(PAID_FRONT, PAID_BACK), checks)).toBe("unprinted-net");
    expect(checks.counts).toEqual({ "products whose price is without printing": 1 });
    // The side is known by its blank option where the key is another
    expect(termsOf({ surcharges: [surcharge("collar", "Kragen", { "ohne Stick": "0.00", "Kragen links": "12.00" })] })).toBe("unprinted-net");
    // Opened with a print, the page asks more, and the scale is still without it
    expect(termsOf({ ...sides(PAID_FRONT, PAID_BACK), priced_order: order({ surcharges_total: "37.84" }) })).toBe("unprinted-net");
  });

  it("hold the printing where one side is printed for nothing", () => {
    const freeFront = { "ohne Druck": "0.00", "linke Brust": "0.00", "beide Seiten": "11.75" };
    expect(termsOf(sides(freeFront, PAID_BACK))).toBe("all-in");
    expect(termsOf({ surcharges: [surcharge("back", "Rückseite", { "Ihr Motiv": "0.00", blanko: "0.00" })] })).toBe("all-in");
  });

  it("are not known where the only free option of a side is not the blank one", () => {
    const checks = new Checks();
    expect(termsOf(sides({ "ohne Bedruckung": "0.00", "linke Brust": "37.84" }, PAID_BACK), checks)).toBe("print-unknown-net");
    expect(checks.counts).toEqual({ "products whose sides to print are free with an unknown option": 1 });
  });

  it("are without printing for a frame, a part or a box of samples", () => {
    for (const key of ["system", "systempiece", "productSample"]) {
      expect(termsOf({ choices: [{ key, name: "System", options: [] }] })).toBe("unprinted-net");
    }
  });

  it("name a surcharge every option of which costs something, and not one that can be left out", () => {
    const checks = new Checks();
    const required = [surcharge("processing", "Weiterverarbeitung", { Nummerierung: "9.90", Perforation: "6.90" })];
    expect(termsOf({ surcharges: required, priced_order: order({ surcharges_total: "9.90", delivery: "35.00" }) }, checks)).toBe("printed-extra-required");
    expect(checks.counts).toEqual({ "products with a required surcharge on top of the price": 1 });
    expect(termsOf({ surcharges: [surcharge("cover", "Inhalt", { liniert: "2.50", blanko: "-22.10" })] })).toBe("all-in");
    expect(termsOf({ surcharges: [surcharge("cover", "Inhalt", {})] })).toBe("all-in");
  });

  it("are not known where the page opens with a paid option, a required one it cannot read among them", () => {
    const checks = new Checks();
    const unreadable = [surcharge("processing", "Weiterverarbeitung", { Nummerierung: "9,90 EUR", Perforation: "" })];
    expect(termsOf({ surcharges: unreadable, priced_order: order({ surcharges_total: "9.90" }) }, checks)).toBe("print-unknown-net");
    expect(checks.counts).toEqual({
      "unreadable surcharge prices": 1, "surcharge options without a price": 1, "products that open with a paid option their price leaves out": 1,
    });
    expect(termsOf({ priced_order: order({ surcharges_total: null }) })).toBe("print-unknown-net");
  });

  it("do not promise the delivery where it is paid on top", () => {
    expect(termsOf({ priced_order: order({ delivery: "35.00" }) })).toBe("printed-no-setup");
  });

  it("are not known for a price without the order it is of", () => {
    const checks = new Checks();
    expect(termsOf({ priced_order: null }, checks)).toBe("print-unknown-net");
    expect(checks.counts).toEqual({ "products that do not say whether their price holds the printing": 1 });
  });
});
