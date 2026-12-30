import { describe, expect, it, vi } from "vitest";
import type { CatalogItem } from "../catalog/store.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";
import type { VariantRow } from "../search/store.js";
import type { PrintAnswer } from "./print-price.js";
import { type AnchorRow, comparisonRow, type OfferChoice, type OfferRow, readTable, type RowPlan, rowPlans, scalesOf, type TableParts } from "./table.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const catalog = vi.hoisted(() => ({ items: vi.fn() }));
vi.mock("../catalog/store.js", () => ({ readCatalogItems: catalog.items }));

const item = (modelId: number, kind: "supplier" | "competitor", code: string): CatalogItem => ({
  modelId, source: { code, name: code, kind }, code: `M${modelId}`, name: "Mug", category: [], textLanguage: "de", categoryLanguage: "de",
  isActive: true, photo: null, variants: 1, price: null, stock: null, offers: [],
});
const offer = (modelId: number, sourceCode: string, changes: Partial<OfferRow> = {}): OfferRow => ({
  modelId, sourceCode, sourceName: sourceCode, code: `C${modelId}`, name: "Becher", pageUrl: `https://shop.example/${modelId}`,
  priceTerms: null, collectedAt: "2026-12-27T04:00:00Z", isAnyQuantity: null, quantityStep: null, deliveryPrice: null, savedDiscount: null, ...changes,
});
const variant = (modelId: number, price: string | null, minQuantity = 1, steps: [number, string][] = []): VariantRow => ({
  id: modelId, modelId, sku: `S${modelId}`, externalId: null, color: null, groupColor: null, size: null, inStock: null,
  nextArrivalDate: null, nextArrivalQuantity: null, price, currency: price === null ? null : "EUR",
  priceMinQuantity: price === null ? null : minQuantity,
  priceSteps: steps.map(([from, amount]) => ({ minQuantity: from, amount })), offer: null, regularPrice: null,
});

function parts(changes: Partial<TableParts> = {}): TableParts {
  return { quantities: [100, 250], printing: "none", collected: new Map(), items: new Map(), offers: new Map(), variants: new Map(), importedAt: new Map(), ...changes };
}

const planOf = (modelId: number, supplierId: number | null, offerIds: number[], changes: Partial<RowPlan> = {}): RowPlan =>
  ({ modelId, supplierId, isPaired: true, offerIds, addedIds: [], removedIds: [], ...changes });

describe("rowPlans", () => {
  const pairs = [
    { competitorModelId: 21, supplierModelId: 1 }, { competitorModelId: 22, supplierModelId: 1 }, { competitorModelId: 23, supplierModelId: 2 },
  ];
  // A comparison of one product
  const plansOf = (anchor: AnchorRow, isPaired = true, choices: OfferChoice[] = []) =>
    rowPlans([anchor], pairs, [{ modelId: anchor.modelId, isPaired }], choices);
  const said = (itemModelId: number, modelId: number, isShown: boolean): OfferChoice => ({ itemModelId, modelId, isShown });

  it("gives a supplier's model every competitor's page paired with it, several of one competitor too", () => {
    expect(plansOf({ modelId: 1, sourceKind: "supplier", supplierIds: [] })).toEqual([planOf(1, 1, [21, 22])]);
  });

  it("keeps a supplier's model no competitor sells", () => {
    expect(plansOf({ modelId: 9, sourceKind: "supplier", supplierIds: [] })).toEqual([planOf(9, 9, [])]);
  });

  it("makes a competitor's product the row of the single model it is paired with since", () => {
    expect(plansOf({ modelId: 21, sourceKind: "competitor", supplierIds: [1] })).toEqual([planOf(21, 1, [21, 22])]);
  });

  it("leaves a competitor's product with no pair, or with several, a row of its own", () => {
    for (const supplierIds of [[], [1, 2]]) {
      expect(plansOf({ modelId: 21, sourceKind: "competitor", supplierIds })).toEqual([planOf(21, null, [21])]);
    }
  });

  it("shows a product put there alone without its pairs, but with what people put beside it", () => {
    const alone = { isPaired: false };
    expect(plansOf({ modelId: 1, sourceKind: "supplier", supplierIds: [] }, false)).toEqual([planOf(1, 1, [], alone)]);
    expect(plansOf({ modelId: 21, sourceKind: "competitor", supplierIds: [1] }, false, [said(21, 23, true)]))
      .toEqual([planOf(21, null, [21, 23], { ...alone, addedIds: [23] })]);
  });

  it("puts and takes off a competitor's product in the row it was said of alone", () => {
    const supplier = (modelId: number): AnchorRow => ({ modelId, sourceKind: "supplier", supplierIds: [] });
    const choices = [said(1, 21, false), said(1, 23, true)];
    expect(rowPlans([supplier(1), supplier(2)], pairs, [{ modelId: 1, isPaired: true }, { modelId: 2, isPaired: true }], choices))
      .toEqual([planOf(1, 1, [22, 23], { addedIds: [23], removedIds: [21] }), planOf(2, 2, [23])]);
  });

  it("does not call added what a pair gives by now, nor removed what no pair gives any more", () => {
    expect(plansOf({ modelId: 1, sourceKind: "supplier", supplierIds: [] }, true, [said(1, 22, true), said(1, 40, false)])).toEqual([planOf(1, 1, [21, 22])]);
  });

  it("keeps the row's own product whatever was said of it while it stood for its supplier's", () => {
    const own = [said(21, 21, false)];
    expect(plansOf({ modelId: 21, sourceKind: "competitor", supplierIds: [1] }, true, own)).toEqual([planOf(21, 1, [22], { removedIds: [21] })]);
    expect(plansOf({ modelId: 21, sourceKind: "competitor", supplierIds: [] }, true, own)).toEqual([planOf(21, null, [21])]);
  });
});

describe("scalesOf", () => {
  it("puts the primary price before its further steps and leaves out a variant without a price", () => {
    expect(scalesOf([variant(1, "2.00", 50, [[100, "1.50"]]), variant(1, null)])).toEqual([
      { currency: "EUR", steps: [{ minQuantity: 50, amount: "2.00" }, { minQuantity: 100, amount: "1.50" }] },
    ]);
  });
});

describe("comparisonRow", () => {
  it("puts the purchase price beside prices of different terms, with a difference for the goods alone", () => {
    const row = comparisonRow(planOf(1, 1, [21, 22], { addedIds: [22], removedIds: [23, 24] }), parts({
      items: new Map([[1, item(1, "supplier", "midocean")]]),
      // The product taken off that is not read is of a competitor left out of the comparison
      offers: new Map([
        [23, offer(23, "competitor-g")],
        [21, offer(21, "competitor-a")],
        [22, offer(22, "competitor-c", { priceTerms: "unprinted-net" })],
      ]),
      variants: new Map([
        [1, [variant(1, "1.00", 1, [[250, "0.80"]])]],
        // Its daily price holds the printing of the page, and the price without it was never collected
        [21, [variant(21, "3.10", 250)]],
        [22, [variant(22, "1.50", 25, [[250, "1.20"]])]],
      ]),
      importedAt: new Map([["midocean", "2026-12-29T03:00:00.000Z"]]),
    }));
    expect(row.purchase).toEqual({
      importedAt: "2026-12-29T03:00:00.000Z",
      prices: [{ kind: "price", amount: "1.00", currency: "EUR", isLowest: false }, { kind: "price", amount: "0.80", currency: "EUR", isLowest: false }],
    });
    expect(row.offers.map((each) => [each.source.code, each.priceTerms, each.isDeliveryIncluded, each.pageUrl])).toEqual([
      ["competitor-a", "page-quantity", true, "https://shop.example/21"], ["competitor-c", "unprinted-net", false, "https://shop.example/22"],
    ]);
    expect(row.offers.map((each) => each.isAddedHere)).toEqual([false, true]);
    expect(row.removed).toEqual([{ modelId: 23, source: { code: "competitor-g", name: "competitor-g" }, code: "C23", name: "Becher" }]);
    expect(row.offers[0]?.prices).toEqual([
      { kind: "not-collected", daily: { kind: "own-steps", quantities: [250], isAll: true } },
      { kind: "not-collected", daily: { kind: "price", amount: "3.10", currency: "EUR", isLowest: false } },
    ]);
    expect(row.offers[1]?.prices).toMatchObject([
      { amount: "1.50", online: { percent: 3, amount: "1.46" }, difference: { amount: "0.5000", percent: 50 } },
      { amount: "1.20", online: { percent: 3, amount: "1.16" }, difference: { amount: "0.4000", percent: 50 } },
    ]);
  });

  describe("with a printing", () => {
    const collected: PrintAnswer[] = [{ kind: "quantity-not-collected", quantities: [250], isAll: true }, {
      kind: "collected", amount: "1.90", currency: "EUR", isLowest: false, total: "475.00", parts: [], prints: ["1-farbig"], isDeliveryIncluded: false,
      isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt: "2026-12-29T10:00:00.000Z",
    }];
    const pricesOf = (printing: ComparisonPrinting) => comparisonRow(planOf(1, 1, [22, 23, 24, 25]), parts({
      printing, items: new Map([[1, item(1, "supplier", "midocean")]]),
      offers: new Map([
        [22, offer(22, "competitor-c", { priceTerms: "unprinted-net" })], [23, offer(23, "competitor-g")], [24, offer(24, "competitor-b")],
        [25, offer(25, "competitor-d")],
      ]),
      variants: new Map([1, 22, 23, 24].map((id) => [id, [variant(id, "1.00")]])), collected: new Map([[22, collected], [25, collected]]),
    })).offers.map((each) => each.prices);

    it("takes the collected prices alone, with no difference from a purchase price that holds no printing", () => {
      const [collectedOne, never, unnamed] = pricesOf("one_color");
      expect(collectedOne).toEqual(collected);
      expect(never).toEqual([{ kind: "not-collected" }, { kind: "not-collected" }]);
      // Of a site whose grid does not name the printing no collection is waited for, and its daily price stands under the reason
      const daily = { kind: "price", amount: "1.00" };
      expect(unnamed).toMatchObject([{ kind: "print-unnamed", prints: [], daily }, { kind: "print-unnamed", prints: [], daily }]);
    });

    it("keeps the daily price of the goods without one, and else takes the collected price in place of the daily", () => {
      const [daily, , , printedDaily] = pricesOf("none");
      expect(daily).toMatchObject([{ kind: "price", difference: { percent: 0 } }, { kind: "price", difference: { percent: 0 } }]);
      expect(printedDaily).toEqual(collected);
    });
  });

  it("has no purchase price and no difference for a competitor's product without a pair", () => {
    const row = comparisonRow(planOf(21, null, [21]), parts({
      items: new Map([[21, item(21, "competitor", "competitor-g")]]), offers: new Map([[21, offer(21, "competitor-g")]]),
      variants: new Map([[21, [variant(21, "2.00")]]]),
    }));
    expect(row).toMatchObject({ modelId: 21, purchase: null, item: { modelId: 21 } });
    expect(row.offers[0]?.prices[0]).toEqual({ kind: "price", amount: "2.00", currency: "EUR", isLowest: false });
  });

  it("says when a supplier was never imported to the end", () => {
    const row = comparisonRow(planOf(1, 1, []), parts({ items: new Map([[1, item(1, "supplier", "anda")]]) }));
    expect(row.purchase).toEqual({ importedAt: null, prices: [{ kind: "no-price" }, { kind: "no-price" }] });
  });
});

describe("readTable", () => {
  const LOG = { error: vi.fn() };
  const DATE = new Date("2026-12-29T10:00:00Z");
  const comparison = { id: 5, name: "Кружки", quantities: [250], competitors: [], printing: "none", isArchived: false, createdAt: DATE, updatedAt: DATE };

  it("answers null for no such comparison, reading nothing else", async () => {
    const findMany = vi.fn();
    const db = { priceComparison: { findUnique: () => Promise.resolve(null) }, source: { findMany } } as unknown as PrismaClient;
    await expect(readTable(db, 5, LOG)).resolves.toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("reads no product for an empty comparison and still names the competitors", async () => {
    const queryRaw = vi.fn();
    const sources = [{ code: "competitor-a", name: "Shop" }];
    const db = {
      priceComparison: { findUnique: () => Promise.resolve({ ...comparison, items: [] }) }, $queryRaw: queryRaw,
      source: { findMany: () => Promise.resolve(sources) },
    } as unknown as PrismaClient;
    await expect(readTable(db, 5, LOG)).resolves.toEqual({
      ...comparison, createdAt: DATE.toISOString(), updatedAt: DATE.toISOString(), sources, rows: [],
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("reads what people said in this comparison of products on sale, and names what they took off", async () => {
    const findChoices = vi.fn(() => Promise.resolve([
      { itemModelId: 1, modelId: 22, isShown: true }, { itemModelId: 1, modelId: 23, isShown: false },
    ]));
    // As readRows asks: the anchors, the pairs, the offers, the variants, the import times
    const asked: unknown[][] = [];
    const answers: [string, unknown[]][] = [
      ["array_position", [{ modelId: 1, sourceKind: "supplier", supplierIds: [] }]],
      ["\"supplierModelId\"", [{ competitorModelId: 21, supplierModelId: 1 }, { competitorModelId: 23, supplierModelId: 1 }]],
      ["\"savedDiscount\"", [offer(21, "competitor-g"), offer(22, "competitor-g"), offer(23, "competitor-g")]],
    ];
    const db = {
      priceComparison: { findUnique: () => Promise.resolve({ ...comparison, items: [{ modelId: 1, isPaired: true }] }) },
      priceComparisonOffer: { findMany: findChoices }, source: { findMany: () => Promise.resolve([]) },
      $queryRaw: (sql: TemplateStringsArray, ...values: unknown[]) => {
        const text = sql.join("?");
        if (text.includes("\"savedDiscount\"")) asked.push(values);
        return Promise.resolve(answers.find(([part]) => text.includes(part))?.[1] ?? []);
      },
    } as unknown as PrismaClient;
    catalog.items.mockResolvedValue(new Map([[1, item(1, "supplier", "midocean")]]));
    const table = await readTable(db, 5, LOG);
    expect(findChoices).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ where: { comparisonId: 5, model: { isActive: true } } }));
    expect(asked[0]).toContainEqual([21, 22, 23]);
    expect(table?.rows[0]?.offers.map((each) => [each.modelId, each.isAddedHere])).toEqual([[21, false], [22, true]]);
    expect(table?.rows[0]?.removed.map((each) => each.modelId)).toEqual([23]);
  });
});
