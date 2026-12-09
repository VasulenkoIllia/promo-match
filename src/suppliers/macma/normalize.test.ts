import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { macmaPrintTechniques } from "./dictionaries.js";
import { kindOf } from "./kinds.js";
import { categoryPath, macmaPrices, materialOf, normalizeMacmaFeed } from "./normalize.js";

function tiers(ek: string[], ka: string[], quantities: string[]): Record<string, string> {
  const row: Record<string, string> = { ARTIKELNR: "1039307" };
  for (let tier = 1; tier <= 9; tier += 1) {
    row[`EKPREIS${tier}`] = ek[tier - 1] ?? "0";
    row[`KAPREIS${tier}`] = ka[tier - 1] ?? "0";
    row[`REMENGE${tier}`] = quantities[tier - 1] ?? "0";
  }
  return row;
}

describe("macmaPrices", () => {
  it("reads the purchase and catalogue scales in EUR, the purchase price of the lowest quantity primary", () => {
    const checks = new Checks();
    const prices = macmaPrices(tiers(["0.04", "0.03"], ["0.06", "0.05"], ["500", "1000"]), checks);
    expect(prices).toEqual([
      { kind: "net", currency: "EUR", minQuantity: 500, amount: "0.04", isPrimary: true, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 500, amount: "0.06", isPrimary: false, validUntil: null },
      { kind: "net", currency: "EUR", minQuantity: 1000, amount: "0.03", isPrimary: false, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 1000, amount: "0.05", isPrimary: false, validUntil: null },
    ]);
    expect(checks.counts).toEqual({});
  });

  it("never makes a catalogue price primary, and counts a price without its quantity", () => {
    const checks = new Checks();
    const prices = macmaPrices(tiers(["0", "2.5"], ["3.9", "3.7"], ["0", "50"]), checks);
    expect(prices.filter((price) => price.isPrimary)).toEqual([expect.objectContaining({ kind: "net", amount: "2.5", minQuantity: 50 })]);
    expect(prices).toHaveLength(2);
    expect(checks.counts).toEqual({ "price tiers without a quantity": 1 });
  });
});

describe("materialOf", () => {
  it("puts the German list in words the material parser reads, keeping an unknown part as it is", () => {
    const checks = new Checks();
    expect(materialOf("Edelstahl,Polypropylen (PP),Kunststoff (ABS),Unbekannt", checks))
      .toEqual({ en: "stainless steel, polypropylene, ABS, Unbekannt", de: "Edelstahl,Polypropylen (PP),Kunststoff (ABS),Unbekannt" });
    expect(checks.counts).toEqual({ "materials without an English name": 1 });
  });
});

describe("categoryPath and kindOf", () => {
  it("takes the first section that is not a label and the kind of the name", () => {
    const checks = new Checks();
    expect(categoryPath({ SPARTE: "PRICE HITS|WRITING" }, "Metal ball pen LUDWIKA", checks, "1")).toEqual(["WRITING", "Ball pens"]);
    expect(categoryPath({ SPARTE: "BAGS" }, "Metal pendant ADRIAN", checks, "2")).toEqual(["BAGS"]);
    expect(checks.counts).toEqual({ "models without a kind": 1 });
  });

  it("reads what a name holds before what it is made of", () => {
    expect(kindOf("Pencil with rubber STEFAN")).toBe("Pencils");
    expect(kindOf("12 coloured pencils in a tube MIA")).toBe("Colouring & art");
    expect(kindOf("Plastic ballpen with highlighter and touch function EMMETT")).toBe("Stylus & multifunction pens");
    expect(kindOf("Candle in frosted glass with bamboo lid JOSEFA")).toBe("Candles & scents");
    expect(kindOf("Rain poncho that folds into a belt bag FAUSTO")).toBe("Ponchos & raincoats");
    expect(kindOf("Cardboard gift box")).toBe("Gift & paper bags");
    expect(kindOf("Glass lunchbox with bamboo lid KYLE")).toBe("Lunch boxes & cutlery");
    expect(kindOf("Cotton gymbag Budapest")).toBe("Drawstring bags");
  });
});

describe("macmaPrintTechniques", () => {
  it("reads the codes as the product pages of macma.de name them", () => {
    expect(macmaPrintTechniques(["T1", "L11", "C2", "DTF3"])).toEqual(["laser", "pad", "transfer", "wrap"]);
    expect(macmaPrintTechniques(["ST2", "HF", "HS", "DC0"])).toEqual(["digital", "embossing", "embroidery", "screen"]);
    expect(macmaPrintTechniques(["ETN1", "0"])).toEqual([]);
    expect(macmaPrintTechniques(["OEM1"])).toEqual(["unconfirmed"]);
  });
});

describe("normalizeMacmaFeed", () => {
  const record = (sku: string, photos: string) => ({
    ...tiers(["0.07"], ["0.11"], ["500"]), ARTIKELNR: sku, INTERNETNR: "12618", HEADLINE_EN: "Solid plastic ball pen SHIRLEY",
    HEADLINE_DE: "Kunststoffkugelschreiber SHIRLEY", FARBE: "black", FARBE_DE: "schwarz", GTIN: "4064571029972",
    SPARTE: "WRITING", MATERIAL: "Kunststoff", GEWICHT: "0.008 kg", URSPRLAND: "CHINA", GROESSE: "ø 1 x 14,3 cm",
    BILDNAME: photos, DRUCK1: "T1", NETTOPREIS: "0.07", LIEFERZEIT: "5", UPSELLING: "1062006  |1112801 ",
  });

  const stock = (records: Record<string, string>[]) => ({
    tag: "STOCK_MACMA", dataSet: { records, unreadRecords: 0, repairedValues: 0 }, updatedAt: null, readAt: "2026-12-07T03:37:32.000Z",
  });

  it("groups the variants by INTERNETNR and keeps only the photos the archive has", () => {
    const catalog = normalizeMacmaFeed({
      source: "macma", feed: "macma", photoNames: new Set(["1261803.jpg", "1261804.jpg"]),
      dataSet: { records: [record("1261804", "1261804"), record("1261803", "1261803|1261803_9")], unreadRecords: 0, repairedValues: 0 },
      stock: stock([]),
    });
    const [model] = catalog.models;
    expect(catalog.models).toHaveLength(1);
    expect(model).toMatchObject({
      code: "12618", category: { en: ["WRITING", "Ball pens"] }, material: { en: "plastic", de: "Kunststoff" },
      weightGrams: "8", countryOfOrigin: "CN", dimensions: "ø 1 x 14,3 cm", printTechniques: ["pad"],
    });
    expect(model?.photos.map((photo) => photo.url)).toEqual([
      "https://data.promotray.de/database_macma/jpg_database_macma.zip/1261803.jpg",
      "https://data.promotray.de/database_macma/jpg_database_macma.zip/1261804.jpg",
    ]);
    expect(model?.variants.map((variant) => [variant.sku, variant.colorCode, variant.stock])).toEqual([["1261803", "03", null], ["1261804", "04", null]]);
    expect(model?.variants[0]?.attributes).toEqual({ LIEFERZEIT: "5", UPSELLING: ["1062006", "1112801"] });
    expect(catalog.checks).toEqual({ "photos not in the archive": 1, "variants without a stock record": 2 });
  });

  // Owner's choice 2026-12-09: Easy Gifts' image server gives what its archive lacks
  it("takes a name the archive lacks from the image server when the source has one, the archive's first", () => {
    const catalog = normalizeMacmaFeed({
      source: "easygifts", feed: "easy", photoNames: new Set(["1261803.jpg"]),
      dataSet: { records: [record("1261803", "1261803|1261803_1")], unreadRecords: 0, repairedValues: 0 },
      stock: stock([]), serverPhotoUrl: (file) => `https://interface.easygifts.de/images/${file}`,
    });
    expect(catalog.models[0]?.photos.map((photo) => [photo.url, photo.variantLinks])).toEqual([
      ["https://data.promotray.de/database_easy/jpg_database_easygifts.zip/1261803.jpg", [{ sku: "1261803", position: 0 }]],
      ["https://interface.easygifts.de/images/1261803_1.jpg", [{ sku: "1261803", position: 1 }]],
    ]);
    expect(catalog.checks).toEqual({ "photos from the image server": 1, "variants without a stock record": 1 });
  });

  it("leaves out a name the archive lacks that is not a plain file name, server or not", () => {
    const catalog = normalizeMacmaFeed({
      source: "easygifts", feed: "easy", photoNames: new Set(),
      dataSet: { records: [record("1261803", "../../api/x|a b|1261803?k=1")], unreadRecords: 0, repairedValues: 0 },
      stock: stock([]), serverPhotoUrl: (file) => `https://interface.easygifts.de/images/${file}`,
    });
    expect(catalog.models[0]?.photos).toEqual([]);
    expect(catalog.checks).toMatchObject({ "photos not in the archive": 3 });
  });

  // Owner's choice 2026-12-07: one record to one variant by ARTIKELNR as written, the base code's not taken for F or H
  it("joins the stock file by ARTIKELNR alone, case and all, and counts what is left on either side", () => {
    const totals = { KW1: "50", STOCK1: "5", KW2: "51", STOCK2: "5", KW3: "52", STOCK3: "5", KW4: "53", STOCK4: "5" };
    const catalog = normalizeMacmaFeed({
      source: "macma", feed: "macma", photoNames: new Set(["1261803.jpg", "1261803F.jpg"]),
      dataSet: { records: [record("1261803", "1261803"), record("1261803F", "1261803F")], unreadRecords: 0, repairedValues: 0 },
      stock: stock([
        { ARTIKELNR: "1261803", ...totals, NEAR_FUTURE: "5", FUTURE: "5", RESERVATION: "0" },
        { ARTIKELNR: "1261803f", ...totals, NEAR_FUTURE: "5", FUTURE: "5", RESERVATION: "0" },
      ]),
    });
    expect(catalog.models[0]?.variants.map((variant) => [variant.sku, variant.stock?.inStock ?? null]))
      .toEqual([["1261803", 5], ["1261803F", null]]);
    expect(catalog.raw.map((raw) => [raw.feed, raw.externalId])).toEqual([["macma", "1261803"], ["macma", "1261803F"], ["STOCK_MACMA", "1261803"]]);
    expect(catalog.checks).toEqual({ "variants without a stock record": 1, "stock records without a variant": 1 });
    expect(catalog.fetched).toMatchObject({ macma: 2, STOCK_MACMA: 2 });
  });
});
