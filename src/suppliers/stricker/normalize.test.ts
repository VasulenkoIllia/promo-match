import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { categoryPath, normalizeStricker, type StrickerFiles } from "./normalize.js";
import { PHOTO_BASE, strickerPhotos } from "./photos.js";
import { strickerPrintTechniques, techniqueNames } from "./print.js";

const PRODUCT = {
  ProdReference: "92070", Name: "CARACAS. Cotton bag (140 g/m²)", Description: "Bag in 100% cotton.", SEOName: "92070",
  Type: "Shopping", TypeCode: "2105", SubType: "Bags - Cotton Shopping Bags", SubTypeCode: "3011", Materials: "100% cotton",
  Brand: "hi!dea™", CombinedSizes: "375 x 415 mm", Weight: 64, WeightGr: "140 g/m²", CountryOfOrigin: "India",
  MainImage: "92070_set.jpg", AllImageList: "92070_set.jpg, 92070_101.jpg, 92070_101-a.jpg, 92070_102.jpg, 92070_999.jpg, 92070_amb.jpg",
  Capacitys: "", Properties: "Long handles", OtherDetails: "", IsStockOut: false, KeyWords: "bag, cotton",
  CustomizationDefault: "Bag - Front (Screen Printing - 250 x 300)", CustomizationDefaultTable: "SCR3-01-01",
};

function optional(sku: string, color: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Sku: sku, WebSku: sku, ProdReference: "92070", Size: "", ColorDesc1: color, ColorDesc2: "", ColorCode: sku.split("-")[1],
    ColorHex1: "#000000", OptionalImage1: `${sku.replace("-", "_")}.jpg`, YourPrice: null,
    MinQt1: 1, Price1: 0.652, MinQt2: 250, Price2: 0.639, NoReplenishment: false,
    Component1: "Bag", Location1: "Front", Area1: "250 x 300", TableCodes1: "SCR3, TRD3", CustomizationTypes1: "Screen Printing, Digital Transfer",
    TableCodesOptions1: "SCR3-01-01, TRD3-01-F", MaxColors1: "4, 13", HandlingCosts1: "0.0, 0.0", ...extra,
  };
}

const files = (): StrickerFiles => ({
  products: [PRODUCT, { ...PRODUCT, ProdReference: "11003", IsStockOut: true, SubType: "", Type: "Write", AllImageList: "" }],
  productsDe: [{ ...PRODUCT, Name: "CARACAS. Baumwolltasche", Description: "Tasche aus Baumwolle.", Materials: "100% Baumwolle", SubType: "Taschen - Baumwolltaschen" }],
  optionals: [
    optional("92070-102", "Brown"), optional("92070-101", "Black", { NoReplenishment: true }),
    optional("11003-124", "Light blue", { ProdReference: "11003", MinQt1: null, Price1: null, MinQt2: null, Price2: null, TableCodes1: "" }),
    optional("55555-1", "Red", { ProdReference: "55555" }),
  ],
  optionalsDe: [
    optional("92070-101", "Schwarz", { CustomizationTypes1: "Siebdruck, Digitaler Transfer" }), optional("92070-102", "Braun"),
  ],
  stocks: [{ Sku: "92070-101", Quantity: 807 }, { Sku: "92070-102", Quantity: 5746 }, { Sku: "11003-124", Quantity: 3 }, { Sku: "1-1", Quantity: 1 }],
  stockUpdatedAt: "2026-12-21T15:52:05.000Z",
});

describe("categoryPath", () => {
  it("splits the SubType into the section and the kind, else takes the Type and the SubType", () => {
    expect(categoryPath({ Type: "Write", SubType: "Writing - Metal Ball pens" })).toEqual(["Writing", "Metal Ball pens"]);
    expect(categoryPath({ Type: "Identification", SubType: "Lanyards" })).toEqual(["Identification", "Lanyards"]);
    expect(categoryPath({ Type: "Write", SubType: "" })).toEqual(["Write"]);
  });
});

describe("strickerPhotos", () => {
  it("puts a variant's own picture first, then its colour's, then the model's; a colour no variant has is left out", () => {
    const checks = new Checks();
    const photos = strickerPhotos("92070", PRODUCT.AllImageList, [
      { sku: "92070-101", colorCode: "101", ownFile: "92070_101.jpg" }, { sku: "92070-102", colorCode: "102", ownFile: "92070_102.jpg" },
    ], checks);
    const links = (sku: string) => photos.flatMap((photo) => photo.variantLinks.filter((link) => link.sku === sku)
      .map((link) => [link.position, photo.url.slice(PHOTO_BASE.length)] as const)).sort(([left], [right]) => left - right).map(([, file]) => file);
    expect(links("92070-101")).toEqual(["92070_101.jpg", "92070_101-a.jpg", "92070_set.jpg", "92070_amb.jpg"]);
    expect(links("92070-102")).toEqual(["92070_102.jpg", "92070_set.jpg", "92070_amb.jpg"]);
    expect(photos.map((photo) => photo.position)).toEqual([0, 1, 2, 3, 4]);
    expect(checks.counts).toEqual({ "photos of a colour no variant has, left out": 1 });
  });

  it("reads the colour of a file whatever the case of the code and with a view after _ or -", () => {
    const checks = new Checks();
    const photos = strickerPhotos("92471A", "92471a_103.jpg, 92471a_103_a.jpg, 92471a_109.jpg, 92521_92681_92682_92359_amb.jpg", [
      { sku: "92471A-103", colorCode: "103", ownFile: "92471a_103.jpg" }, { sku: "92471A-105", colorCode: "105", ownFile: null },
      { sku: "92471A-X1", colorCode: "X1", ownFile: null },
    ], checks);
    expect(photos.map((photo) => [photo.url.slice(PHOTO_BASE.length), photo.variantLinks.map((link) => [link.sku, link.position])])).toEqual([
      ["92471a_103.jpg", [["92471A-103", 0]]], ["92471a_103_a.jpg", [["92471A-103", 1]]],
      ["92521_92681_92682_92359_amb.jpg", [["92471A-103", 2], ["92471A-105", 0], ["92471A-X1", 0]]],
    ]);
    expect(checks.counts).toEqual({ "photos of a colour no variant has, left out": 1, "colour codes other than three digits": 1 });
  });
});

describe("print techniques", () => {
  it("names each code from the rows and puts the names on the shared list", () => {
    const names = techniqueNames([{ TableCodes1: "LSR3, PDP1", CustomizationTypes1: "Rotary Laser, Pad Printing", TableCodes2: "STK1", CustomizationTypes2: "Stickers" }]);
    expect([...names]).toEqual([["LSR3", "Rotary Laser"], ["PDP1", "Pad Printing"], ["STK1", "Stickers"]]);
    expect(strickerPrintTechniques(["LSR3", "PDP1", "STK1", "HYD1"], new Map([...names, ["HYD1", "Hydroglaze Mate"]])))
      .toEqual(["laser", "pad", "unconfirmed", "wrap"]);
  });
});

describe("normalizeStricker", () => {
  it("builds models with variants, German texts, sale, discontinued and stock", () => {
    const catalog = normalizeStricker(files());
    expect(catalog.models.map((model) => model.code)).toEqual(["11003", "92070"]);
    const bag = catalog.models[1];
    expect(bag?.name).toEqual({ en: "CARACAS. Cotton bag (140 g/m²)", de: "CARACAS. Baumwolltasche" });
    expect(bag?.category).toEqual({ en: ["Bags", "Cotton Shopping Bags"], de: ["Taschen", "Baumwolltaschen"] });
    expect(bag?.specFields).toEqual({ volume: null, gsm: "140 g/m²", texts: ["Long handles"] });
    expect(bag?.weightGrams).toBe("64");
    expect(bag?.printTechniques).toEqual(["screen", "transfer"]);
    expect(bag?.variants.map((variant) => [variant.sku, variant.color, variant.status, variant.offer, variant.stock?.inStock]))
      .toEqual([["92070-101", { en: "Black", de: "Schwarz" }, "discontinued", null, 807], ["92070-102", { en: "Brown", de: "Braun" }, null, null, 5746]]);
    expect(bag?.variants[0]?.attributes).toEqual({ ColorHex1: "#000000" });
    const stockout = catalog.models[0];
    expect(stockout?.variants[0]?.offer).toBe("sale");
    expect(stockout?.category).toEqual({ en: ["Write"] });
    expect(catalog.techniques).toEqual([
      { code: "SCR3", name: { en: "Screen Printing", de: "Siebdruck" } }, { code: "TRD3", name: { en: "Digital Transfer", de: "Digitaler Transfer" } },
    ]);
    expect(catalog.checks).toMatchObject({
      "variants without a product": 1, "stock records without a variant": 1, "variants without a price": 1,
      "discontinued variants (NoReplenishment)": 1, "models of the Stockout catalogue, on sale": 1, "models without German texts": 1,
    });
    expect(catalog.fetched).toMatchObject({ "products en": 2, "optionals en": 4, stocks: 4, models: 2 });
  });

  it("stops before writing when too many variants lack a price", () => {
    const thin = files();
    const rows = Array.from({ length: 30 }, (_, index) => optional(`92070-${200 + index}`, "Red", { MinQt1: null, Price1: null, MinQt2: null, Price2: null }));
    thin.optionals = rows;
    expect(() => normalizeStricker(thin)).toThrow("stricker: 30 of 30 variants without a price");
  });

  it("stops before writing when a renamed field leaves the descriptions empty or the flags unread", () => {
    const many = files();
    const codes = Array.from({ length: 30 }, (_, index) => String(90_000 + index));
    many.products = codes.map((code) => ({ ...PRODUCT, ProdReference: code, Description: undefined }));
    many.optionals = codes.map((code) => optional(`${code}-101`, "Black", { ProdReference: code }));
    many.stocks = codes.map((code) => ({ Sku: `${code}-101`, Quantity: 1 }));
    expect(() => normalizeStricker(many)).toThrow("stricker: 30 of 30 models without an English description");
    many.products = codes.map((code) => ({ ...PRODUCT, ProdReference: code }));
    many.optionals = codes.map((code) => optional(`${code}-101`, "Black", { ProdReference: code, NoReplenishment: "yes" }));
    expect(() => normalizeStricker(many)).toThrow("stricker: 30 of 30 variants with NoReplenishment other than true or false");
  });
});
