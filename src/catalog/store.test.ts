import { describe, expect, it, vi } from "vitest";
import { parseCatalogBody } from "./request.js";
import { catalogItem, catalogWhere, coverOrder } from "./store.js";

// config.ts reads DATABASE_URL on import, through the search's filters
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

describe("catalogItem", () => {
  const row = {
    modelId: 4, sourceCode: "axpol", sourceName: "Axpol", sourceKind: "supplier" as const, code: "V0001", name: "Pen", category: ["WRITING", "pens"],
    textLanguage: "de" as const, categoryLanguage: "en" as const, isActive: true, photoUrl: "https://cdn.example/1.jpg", thumbSha256: null, variants: 3, stock: 120, offers: ["sale", "promotion"],
    priceAmount: "0.5500", priceCurrency: "EUR", priceMinQuantity: 1, savedDiscount: 25,
  };

  it("gives the lowest price with its lot, the stock and the offers in order", () => {
    expect(catalogItem(row)).toEqual({
      modelId: 4, source: { code: "axpol", name: "Axpol", kind: "supplier" }, code: "V0001", name: "Pen", category: ["WRITING", "pens"],
      textLanguage: "de", categoryLanguage: "en", isActive: true, photo: { url: "https://cdn.example/1.jpg", thumbUrl: null }, variants: 3,
      price: { amount: "0.5500", currency: "EUR", minQuantity: 1 }, stock: 120, offers: ["promotion", "sale"],
    });
  });

  it("sets the online price beside a competitor's own, never beside a supplier's", () => {
    // 25 is our own discount of the supplier, which its price holds already
    expect(catalogItem(row).price).not.toHaveProperty("online");
    expect(catalogItem({ ...row, sourceCode: "competitor-c", sourceKind: "competitor", savedDiscount: null }).price)
      .toMatchObject({ amount: "0.5500", online: { percent: 3, amount: "0.53" } });
  });

  it("shows no price, photo or offers where the model has none", () => {
    expect(catalogItem({ ...row, photoUrl: null, priceAmount: null, offers: null, stock: null })).toMatchObject({
      photo: null, price: null, offers: [], stock: null,
    });
  });

  it("shows a competitor's cover only as our copy, never its site's address", () => {
    const sha = "a".repeat(64);
    const competitor = { ...row, sourceKind: "competitor" as const, photoUrl: "https://shop.example/1.jpg" };
    expect(catalogItem({ ...competitor, thumbSha256: sha }).photo)
      .toEqual({ url: `/api/photos/stored/${sha}.webp`, thumbUrl: `/api/photos/stored/${sha}.webp` });
    expect(catalogItem({ ...competitor, thumbSha256: null }).photo).toBeNull();
  });
});

describe("catalogWhere", () => {
  it("holds stock and offer to one active variant, and the words to the code, the name or a SKU", () => {
    const query = parseCatalogBody({ filters: { minStock: 10 }, price: { max: 2 }, offers: ["sale"], text: "v_1" });
    const where = catalogWhere(query, { minStock: 10 }, { 1: 7 });
    expect(where.sql.match(/EXISTS \(SELECT 1 FROM variant v /g)).toHaveLength(1);
    expect(where.sql).toContain("m.is_active");
    expect(where.values).toEqual(expect.arrayContaining([10, 2, ["sale"], "%v\\_1%"]));
  });

  // With any variant's price «1 до 2» showed cards of 0.26 (test on the live site, 2027-01-01)
  it("holds the price to the lowest of the model's active variants, apart from the variant of the stock", () => {
    const priced = catalogWhere(parseCatalogBody({ price: { min: 1, max: 2 }, filters: { minStock: 10 } }), { minStock: 10 }, {});
    expect(priced.sql).toMatch(/m\.id IN \(SELECT v\.model_id FROM variant v JOIN price pr .*pr\.is_primary AND pr\.is_active\s+JOIN source s ON s\.id = v\.source_id WHERE s\.kind = 'supplier' AND v\.is_active\s+GROUP BY v\.model_id HAVING min\(pr\.amount\) >= \?::numeric AND min\(pr\.amount\) <= \?::numeric\)/);
    expect(priced.values).toEqual(expect.arrayContaining([1, 2, 10]));
    expect(catalogWhere(parseCatalogBody({ price: { min: 1 } }), {}, {}).sql).not.toContain("<=");
    expect(catalogWhere(parseCatalogBody({}), {}, {}).sql).not.toContain("price pr");
  });

  it("finds each word in the name in every language the model has, not only the English one", () => {
    const where = catalogWhere(parseCatalogBody({ text: "Bavary Tasse" }), {}, {}).sql;
    expect(where.match(/EXISTS \(SELECT 1 FROM jsonb_each_text\(m\.name\) n WHERE n\.value ILIKE \?\)/g)).toHaveLength(2);
    expect(where).not.toContain("m.name->>");
  });

  // An EXISTS on each model took 1.1 s a page, and a list with repeats can outgrow work_mem (2026-12-31)
  it("reads the SKUs of a word as one list of models without repeats", () => {
    const where = catalogWhere(parseCatalogBody({ text: "mug" }), {}, {}).sql;
    expect(where).toContain("m.id IN (SELECT DISTINCT w.model_id FROM variant w WHERE w.sku ILIKE ?)");
    expect(where).not.toContain("w.model_id = m.id");
  });

  it("shows inactive models too when asked, unless a variant filter needs an active variant", () => {
    const shown = parseCatalogBody({ isInactiveShown: true, scope: "all" });
    expect(catalogWhere(shown, {}, {}).sql).toBe("true");
    const withStock = parseCatalogBody({ isInactiveShown: true, filters: { minStock: 1 } });
    const where = catalogWhere(withStock, { minStock: 1 }, {}).sql;
    expect(where).not.toContain("m.is_active");
    expect(where).toContain("v.is_active");
  });

  it("shows the suppliers' models unless the competitors' or all are asked for", () => {
    const kindOf = (scope?: "suppliers" | "competitors" | "all") =>
      /s\.kind = '(\w+)'/.exec(catalogWhere(parseCatalogBody({ isInactiveShown: true, scope }), {}, {}).sql)?.[1] ?? null;
    expect(kindOf()).toBe("supplier");
    expect(kindOf("competitors")).toBe("competitor");
    expect(kindOf("all")).toBeNull();
  });

  it("refuses a scope or offers among the filters: the catalogue takes its own beside them", () => {
    expect(() => parseCatalogBody({ filters: { scope: "competitors" } })).toThrow("beside the filters");
    expect(() => parseCatalogBody({ filters: { offers: ["sale"] } })).toThrow("offers beside the filters");
  });
});

describe("coverOrder", () => {
  it("puts a photo that failed after the rest, then a photo of a variant a word names first", () => {
    const named = coverOrder(["16225-02", "colpo"]);
    expect(named.sql.indexOf("p.status = 'failed'")).toBeLessThan(named.sql.indexOf("lower(v.sku) = ANY"));
    expect(named.sql.indexOf("lower(v.sku) = ANY")).toBeLessThan(named.sql.indexOf("p.position"));
    expect(named.values).toEqual([["16225-02", "colpo"]]);
  });

  it("names no variant without words", () => {
    expect(coverOrder([]).sql).toBe("p.is_active DESC, p.status = 'failed', p.position, p.id");
  });
});
