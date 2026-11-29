import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { AXPOL_DISCOUNT_PERCENT } from "../discounts.js";
import {
  axpolOffer, axpolPrices, axpolStock, lessPercent, normalizeAxpol, splitCode,
} from "./normalize.js";

// Records shaped like Product.List, Stock.List and Printing.List of the smoke test; prices made up
function product(productId: string, codeErp: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    productId, CodeERP: codeErp, EAN: "", Brand: "", TitlePL: "Notatnik A5", TitleEN: "A5 notebook", TitleDE: "", TitleFR: "",
    DescriptionEN: "PU notebook &amp; pen", MaterialEN: "PU", MainCategoryEN: "OFFICE", SubCategoryEN: "notebooks",
    MainCategoryPL: "BIURO", SubCategoryPL: "", ColorEN: "black", ColorPL: "czarny", Dimensions: "1,5 x 14,5 x 21,5 cm.",
    ItemWeightG: "19,5", CountryOfOrigin: "CN", Page: "424", Film: "",
    NetPriceEUR: "3,40", CatalogPriceEUR: "5.10", NetPriceGBP: "0.00", CatalogPriceGBP: "0.00", FinalNetPrice: 0,
    Promotion: "0", Sale: "0",
    InStock: "56", reserved: "0", onOrder: "2", nextDelivery: "7 000", Days: "2-3",
    Foto: [`https://files.axpol.com/fotohr/${codeErp.toLowerCase()}__b_1.jpg`, "https://files.axpol.com/foto_add_view/shared.jpg"],
    ...extra,
  };
}

const products = new Map([
  ["6052", product("6052", "P773.425")],
  ["6051", product("6051", "P773.421")],
  ["11632", product("11632", "V6520-00", { TitleEN: "Bamboo pen", Foto: [], FinalNetPrice: 1, Sale: "1" })],
  ["9000", product("9000", "SOLO1", { NetPriceEUR: "0" })],
  ["9001", product("9001", "P773.425")],
]);
const stock = new Map([
  ["6051", { CodeERP: "P773.421", InStock: "3 030", reserved: "1", onOrder: "", nextDelivery: "20 000", Days: "2-3" }],
  ["6052", { CodeERP: "P773.425", InStock: "0", reserved: "0", onOrder: "0", nextDelivery: "", Days: "" }],
  ["7777", { CodeERP: "GONE.1", InStock: "5" }],
]);
const printing = new Map([
  ["11632", { productId: "11632", CodeERP: "V6520-00", Print: [{ PositionId: 1, Position: "opakowanie - przód", Size: "30x50", Technique: ["TF1", ""] }] }],
]);

describe("splitCode", () => {
  it("reads the code schemes of the full catalogue", () => {
    expect(splitCode("T9105.001.XL")).toEqual({ model: "T9105", color: "001", size: "XL" });
    expect(splitCode("V6520-00")).toEqual({ model: "V6520", color: "00", size: null });
    expect(splitCode("HE332-16")).toEqual({ model: "HE332", color: "16", size: null });
    expect(splitCode("V7330/A-05")).toEqual({ model: "V7330/A", color: "05", size: null });
    expect(splitCode("P322.081")).toEqual({ model: "P322.08", color: "1", size: null });
    expect(splitCode("P322.4901")).toEqual({ model: "P322.490", color: "1", size: null });
  });

  it("keeps a code it cannot read as a model of its own", () => {
    expect(splitCode("symbol")).toEqual({ model: "symbol", color: null, size: null });
    expect(splitCode("P322.A")).toEqual({ model: "P322.A", color: null, size: null });
    expect(splitCode("-5")).toEqual({ model: "-5", color: null, size: null });
  });
});

describe("lessPercent", () => {
  it("takes the percent off on the digits", () => {
    expect(lessPercent("3.40", AXPOL_DISCOUNT_PERCENT)).toBe("2.55");
    expect(lessPercent("0.03", AXPOL_DISCOUNT_PERCENT)).toBe("0.0225");
    expect(lessPercent("162", AXPOL_DISCOUNT_PERCENT)).toBe("121.5");
    expect(lessPercent("4", AXPOL_DISCOUNT_PERCENT)).toBe("3");
    expect(lessPercent("0.1", 30)).toBe("0.07");
  });
});

describe("axpolPrices", () => {
  it("makes our net price primary: NetPriceEUR less 25% when FinalNetPrice is 0, the catalogue price beside it", () => {
    expect(axpolPrices({ NetPriceEUR: "3,40", CatalogPriceEUR: "5.10", FinalNetPrice: 0 }, new Checks())).toEqual([
      { kind: "net", currency: "EUR", minQuantity: 1, amount: "2.55", isPrimary: true, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 1, amount: "5.10", isPrimary: false, validUntil: null },
    ]);
  });

  it("keeps NetPriceEUR as it is when FinalNetPrice marks it final, and never makes FinalNetPrice a price", () => {
    expect(axpolPrices({ NetPriceEUR: "1,87", CatalogPriceEUR: "3.40", FinalNetPrice: 1 }, new Checks())).toEqual([
      { kind: "net", currency: "EUR", minQuantity: 1, amount: "1.87", isPrimary: true, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 1, amount: "3.40", isPrimary: false, validUntil: null },
    ]);
    expect(axpolPrices({ NetPriceEUR: "", FinalNetPrice: 1 }, new Checks())).toEqual([]);
  });

  it("counts a FinalNetPrice other than 0 or 1 and gives no discount then", () => {
    const checks = new Checks();
    for (const flag of [undefined, "", "yes", 9.5]) {
      expect(axpolPrices({ CodeERP: "V1-00", NetPriceEUR: "3.40", FinalNetPrice: flag }, checks)[0]?.amount).toBe("3.40");
    }
    expect(checks.counts).toEqual({ "FinalNetPrice values other than 0 or 1": 4 });
    expect(checks.examples["FinalNetPrice values other than 0 or 1"]?.[0]).toBe("V1-00");
  });

  it("takes the admin's discount instead of 25% where the card sets one, and none to a final price", () => {
    expect(axpolPrices({ NetPriceEUR: "3.40", FinalNetPrice: 0 }, new Checks(), 30)[0]?.amount).toBe("2.38");
    expect(axpolPrices({ NetPriceEUR: "3.40", FinalNetPrice: 0 }, new Checks(), 0)[0]?.amount).toBe("3.4");
    expect(axpolPrices({ NetPriceEUR: "1.87", FinalNetPrice: 1 }, new Checks(), 30)[0]?.amount).toBe("1.87");
  });

  it("gives the discount to a sale variant with FinalNetPrice 0, as the live data show for 28 of them", () => {
    const record = { NetPriceEUR: "3,40", FinalNetPrice: 0, Sale: "1", Promotion: "0" };
    expect(axpolPrices(record, new Checks())[0]?.amount).toBe("2.55");
    expect(axpolOffer(record, new Checks())).toBe("sale");
  });

  it("counts a price in exponent form instead of failing the import", () => {
    const checks = new Checks();
    expect(axpolPrices({ CodeERP: "V1-00", NetPriceEUR: 1e-7, FinalNetPrice: 0 }, checks)).toEqual([]);
    expect(checks.counts).toEqual({ "NetPriceEUR prices not in plain digits": 1 });
  });

  it("takes no PLN price of the Polish site for a EUR one", () => {
    expect(axpolPrices({ NetPricePLN: "3,40", CatalogPricePLN: "5.10" }, new Checks())).toEqual([]);
  });

  it("counts a price it cannot read, but not a price of 0", () => {
    const checks = new Checks();
    expect(axpolPrices({ CodeERP: "V1-00", NetPriceEUR: "n/a", CatalogPriceEUR: "-3", FinalNetPrice: "0,00" }, checks)).toEqual([]);
    expect(checks.counts).toEqual({ "unreadable NetPriceEUR prices": 1, "unreadable CatalogPriceEUR prices": 1 });
    expect(checks.examples["unreadable NetPriceEUR prices"]).toEqual(["V1-00"]);
  });
});

describe("axpolOffer", () => {
  it("reads Promotion and Sale marks", () => {
    const checks = new Checks();
    expect(axpolOffer({ Promotion: "1", Sale: "0" }, checks)).toBe("promotion");
    expect(axpolOffer({ Promotion: 0, Sale: 1 }, checks)).toBe("sale");
    expect(axpolOffer({ Promotion: "0", Sale: "0" }, checks)).toBeNull();
    expect(checks.counts).toEqual({});
  });

  it("counts a mark other than 0 or 1 and both marks together", () => {
    const checks = new Checks();
    expect(axpolOffer({ CodeERP: "V1-00", Promotion: "Y", Sale: "0" }, checks)).toBeNull();
    expect(axpolOffer({ CodeERP: "V1-01" }, checks)).toBeNull();
    expect(axpolOffer({ CodeERP: "V1-02", Promotion: 1, Sale: 1 }, checks)).toBe("promotion");
    expect(checks.counts).toEqual({
      "Promotion values other than 0 or 1": 2, "Sale values other than 0 or 1": 1, "variants marked both promotion and sale": 1,
    });
  });
});

describe("axpolStock", () => {
  it("reads numbers with spaces and leaves the missing ones empty", () => {
    expect(axpolStock({ InStock: "3 030", reserved: "1", onOrder: "", nextDelivery: "20 000", Days: "2-3" }, new Checks())).toEqual({
      inStock: 3030, reserved: 1, onOrder: null, nextArrivalQuantity: 20_000, nextArrivalDate: null, leadTime: "2-3",
      arrivals: [], sourceUpdatedAt: null,
    });
    expect(axpolStock({ InStock: "" }, new Checks())).toBeNull();
    expect(axpolStock(undefined, new Checks())).toBeNull();
  });

  it("counts a quantity it cannot read", () => {
    const checks = new Checks();
    expect(axpolStock({ CodeERP: "V1-00", InStock: "lots" }, checks)).toBeNull();
    expect(checks.counts).toEqual({ "unreadable stock quantities": 1 });
  });
});

describe("normalizeAxpol", () => {
  const snapshot = normalizeAxpol({ products, stock, printing });
  const byCode = new Map(snapshot.models.map((model) => [model.code, model]));

  it("groups colours into models sorted by code", () => {
    expect(snapshot.models.map((model) => model.code)).toEqual(["P773.42", "SOLO1", "V6520"]);
    expect(byCode.get("P773.42")?.variants.map((variant) => variant.sku)).toEqual(["P773.421", "P773.425"]);
    expect(byCode.get("P773.42")?.variants[0]?.colorCode).toBe("1");
  });

  it("cleans the model's texts and numbers", () => {
    expect(byCode.get("P773.42")).toMatchObject({
      name: { pl: "Notatnik A5", en: "A5 notebook" },
      description: { en: "PU notebook & pen" },
      category: { en: ["OFFICE", "notebooks"], pl: ["BIURO"] },
      weightGrams: "19.5",
      brand: null,
    });
  });

  it("keeps one photo per URL with the variants that show it", () => {
    const photos = byCode.get("P773.42")?.photos ?? [];
    expect(photos.map((photo) => photo.url)).toEqual([
      "https://files.axpol.com/fotohr/p773.421__b_1.jpg",
      "https://files.axpol.com/foto_add_view/shared.jpg",
      "https://files.axpol.com/fotohr/p773.425__b_1.jpg",
    ]);
    expect(photos[1]?.variantLinks).toEqual([{ sku: "P773.421", position: 1 }, { sku: "P773.425", position: 1 }]);
  });

  it("joins stock and printing by CodeERP", () => {
    expect(byCode.get("P773.42")?.variants[0]?.stock?.inStock).toBe(3030);
    expect(byCode.get("V6520")?.variants[0]?.printing).toEqual([
      { positionId: 1, name: { pl: "opakowanie - przód" }, size: "30x50", techniques: ["TF1"] },
    ]);
  });

  it("keeps the unmapped fields as attributes, never the prices, GBP ones included, nor the marks", () => {
    const attributes = byCode.get("P773.42")?.variants[0]?.attributes ?? {};
    expect(attributes).toEqual({ Page: "424" });
  });

  it("gives a sale variant its mark and its net price without the discount", () => {
    const variant = byCode.get("V6520")?.variants[0];
    expect(variant?.offer).toBe("sale");
    expect(variant?.prices.find((price) => price.isPrimary)?.amount).toBe("3.40");
    expect(byCode.get("P773.42")?.variants[0]).toMatchObject({ offer: null, prices: [{ kind: "net", amount: "2.55" }, {}] });
  });

  it("counts what the report should show", () => {
    expect(snapshot.checks).toMatchObject({
      "products with a repeated CodeERP": 1,
      "codes that are a model of their own (no colour or size)": 1,
      "variants without stock": 2,
      "variants without a net price": 1,
      "variants without photos": 1,
      "stock records without a product": 1,
    });
    expect(snapshot.examples["stock records without a product"]).toEqual(["GONE.1"]);
  });

  it("keeps every raw record by its feed and key", () => {
    expect(snapshot.raw.filter((raw) => raw.feed === "Product.List")).toHaveLength(5);
    expect(snapshot.raw.find((raw) => raw.feed === "Stock.List" && raw.externalId === "7777")).toBeDefined();
  });
});
