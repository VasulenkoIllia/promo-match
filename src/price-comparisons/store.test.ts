import { describe, expect, it, vi } from "vitest";
import type { ModelMatches } from "../catalog/matches.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { AlreadyCompared, ComparisonFull, ComparisonInputError, ComparisonNotFound } from "./errors.js";
import { createPriceComparisonsService, MAX_ADDED_OFFERS, MAX_ITEMS } from "./store.js";
import type { AnchorRow } from "./table.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const matches = vi.hoisted(() => ({ read: vi.fn<() => Promise<ModelMatches>>() }));
vi.mock("../catalog/matches.js", () => ({ readMatches: matches.read }));

const LOG = { error: vi.fn() };
const ORDERS = { canCollect: () => Promise.resolve(true) };
const supplier = (modelId: number) => ({ modelId, source: { code: "midocean", name: "Midocean" }, code: `MO${modelId}`, name: "Mug", isManual: false });
const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "7.10.0" });

const anchorOf = (modelId: number): AnchorRow => ({ modelId, sourceKind: "supplier", supplierIds: [] });

const sourceOf = (kind: "supplier" | "competitor", code: string) => ({ isActive: true, source: { kind, code } });

// The catalogue: 21 and 22 are products of competitor-c, 404 is not there, the rest are suppliers' models
const COMPETITOR_IDS = [21, 22];
const findModel = ({ where: { id } }: { where: { id: number } }) => Promise.resolve(
  id === 404 ? null : COMPETITOR_IDS.includes(id) ? sourceOf("competitor", "competitor-c") : sourceOf("supplier", "midocean"),
);

// A comparison holding these products, suppliers' unless told; locked: the row the insert waits for
function dbWith(modelIds: number[], {
  locked = [{ competitors: [] as string[] }], anchors = modelIds.map(anchorOf), create = vi.fn(() => Promise.resolve({})),
  aloneIds = [] as number[],
} = {}) {
  const update = vi.fn<(change: { data: { competitors?: string[] } }) => Promise<object>>(() => Promise.resolve({}));
  const updateMany = vi.fn(() => Promise.resolve({ count: 1 }));
  const deleteMany = vi.fn(() => Promise.resolve({ count: 0 }));
  const tx = {
    $queryRaw: vi.fn().mockResolvedValueOnce(locked).mockResolvedValueOnce(anchors), priceComparison: { update },
    priceComparisonItem: {
      findMany: () => Promise.resolve(modelIds.map((modelId) => ({ modelId, isPaired: !aloneIds.includes(modelId) }))), create, updateMany,
    },
    priceComparisonOffer: { deleteMany }, productModel: { findUnique: findModel },
  };
  const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
  return { service: createPriceComparisonsService(db, LOG, ORDERS), create, update, updateMany, deleteMany };
}
const pairedWith = (supplierIds: number[], modelId = 21): AnchorRow => ({ modelId, sourceKind: "competitor", supplierIds });

describe("adding a product", () => {
  it("keeps a supplier's model as it is and marks the comparison changed", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create, update } = dbWith([1]);
    await expect(service.add(5, 7, true)).resolves.toEqual({ isAdded: true, modelId: 7, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 7, isPaired: true } });
    expect(update).toHaveBeenCalledOnce();
  });

  it("keeps the supplier's model of a competitor's product with a single pair", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3)], removed: [] });
    const { service, create } = dbWith([]);
    await expect(service.add(5, 21, true)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 3, isPaired: true } });
  });

  it("asks which model when the competitor's product is several suppliers', and adds nothing", async () => {
    const suppliers = [supplier(3), supplier(4)];
    matches.read.mockResolvedValue({ competitors: [], suppliers, removed: [] });
    const { service, create } = dbWith([]);
    await expect(service.add(5, 21, true)).resolves.toEqual({ isAdded: false, suppliers });
    // The one picked is no pair of it by now
    await expect(service.add(5, 21, true, 8)).resolves.toEqual({ isAdded: false, suppliers });
    // One other is left: it is not added in place of the one picked
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3)], removed: [] });
    await expect(service.add(5, 21, true, 4)).resolves.toEqual({ isAdded: false, suppliers: [supplier(3)] });
    expect(create).not.toHaveBeenCalled();
  });

  it("adds the model picked, and chooses the competitor of the product it was picked for", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3), supplier(4)], removed: [] });
    const { service, create, update } = dbWith([], { locked: [{ competitors: ["competitor-a"] }] });
    await expect(service.add(5, 21, true, 4)).resolves.toEqual({ isAdded: true, modelId: 4, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 4, isPaired: true } });
    expect(update.mock.calls[0]?.[0].data.competitors).toEqual(["competitor-a", "competitor-c"]);
  });

  it("adds a product once, a full comparison's own product too", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create, update } = dbWith(Array.from({ length: MAX_ITEMS }, (_item, index) => index + 1));
    await expect(service.add(5, 7, false)).resolves.toEqual({ isAdded: true, modelId: 7, isNew: false });
    expect(update).not.toHaveBeenCalled();
    await expect(dbWith([7]).service.add(5, 7, true)).resolves.toEqual({ isAdded: true, modelId: 7, isNew: false });
    expect(create).not.toHaveBeenCalled();
  });

  it("brings a product that has its row into sight there, when it is asked for with its pairs", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3)], removed: [] });
    // The supplier's model stands alone, the product may have been taken off, and its competitor is not chosen
    const { service, create, update, updateMany, deleteMany } = dbWith([3], { aloneIds: [3], locked: [{ competitors: ["competitor-a"] }] });
    await expect(service.add(5, 21, true)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: false });
    expect(create).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({ where: { comparisonId: 5, modelId: 3 }, data: { isPaired: true } });
    expect(deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { comparisonId: 5, itemModelId: 3, modelId: 21, isShown: false } });
    expect(update.mock.calls[0]?.[0].data.competitors).toEqual(["competitor-a", "competitor-c"]);
  });

  it("leaves the model standing alone as it is when another row has it with its pairs", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, updateMany } = dbWith([3, 21], { anchors: [anchorOf(3), pairedWith([3])], aloneIds: [3] });
    await expect(service.add(5, 3, true)).resolves.toMatchObject({ isNew: false });
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({ where: { comparisonId: 5, modelId: 21 }, data: { isPaired: true } });
  });

  it("does not add a supplier's model beside a competitor's product paired with it since", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create } = dbWith([21], { anchors: [pairedWith([3])] });
    await expect(service.add(5, 3, true)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: false });
    expect(create).not.toHaveBeenCalled();
    // Several pairs: the kept product stays itself, so the model is a row of its own
    await expect(dbWith([21], { anchors: [pairedWith([3, 4])] }).service.add(5, 3, true)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: true });
  });

  it("keeps a competitor's product itself when it is added alone, whatever its pairs", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3), supplier(4)], removed: [] });
    const { service, create } = dbWith([3]);
    await expect(service.add(5, 21, false)).resolves.toEqual({ isAdded: true, modelId: 21, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 21, isPaired: false } });
  });

  it("adds a supplier's model with its pairs beside a competitor's product that stands alone", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service } = dbWith([21], { anchors: [pairedWith([3])], aloneIds: [21] });
    await expect(service.add(5, 3, true)).resolves.toMatchObject({ isNew: true });
  });

  it("chooses the competitor of the product added, where only some are chosen", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3)], removed: [] });
    const chosenAfter = async (competitors: string[]) => {
      const { service, update } = dbWith([], { locked: [{ competitors }] });
      await service.add(5, 21, true);
      return update.mock.calls[0]?.[0].data.competitors;
    };
    await expect(chosenAfter(["competitor-a"])).resolves.toEqual(["competitor-a", "competitor-c"]);
    // Every one is shown, or this one is already
    await expect(chosenAfter([])).resolves.toBeUndefined();
    await expect(chosenAfter(["competitor-c"])).resolves.toBeUndefined();
  });

  it("refuses a product past the bound", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create } = dbWith(Array.from({ length: MAX_ITEMS }, (_item, index) => index + 1));
    await expect(service.add(5, 100, true)).rejects.toThrow(ComparisonFull);
    expect(create).not.toHaveBeenCalled();
  });

  it("says when the comparison or the product is not there, and passes other errors on", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    await expect(dbWith([], { locked: [] }).service.add(5, 7, true)).rejects.toThrow(ComparisonNotFound);
    await expect(dbWith([]).service.add(5, 404, true)).rejects.toThrow(ComparisonNotFound);
    await expect(dbWith([], { create: vi.fn(() => Promise.reject(new Error("down"))) }).service.add(5, 7, true)).rejects.toThrow("down");
  });
});

describe("a competitor's product beside one of the comparison", () => {
  // null: the comparison has no such product, the catalogue no such model
  interface Beside {
    item?: { modelId: number; isPaired: boolean } | null;
    anchor?: AnchorRow;
    // Whether a pair gives the product to the row's supplier's model
    pairs?: number;
    model?: ReturnType<typeof sourceOf> | null;
    shown?: number;
    competitors?: string[];
  }
  function dbWithItem({
    item = { modelId: 1, isPaired: true }, anchor = anchorOf(1), pairs = 0, model = sourceOf("competitor", "competitor-c"), shown = 0, competitors = [],
  }: Beside = {}) {
    const upsert = vi.fn(() => Promise.resolve({}));
    const update = vi.fn(() => Promise.resolve({}));
    const deleteMany = vi.fn(() => Promise.resolve({ count: 1 }));
    const count = vi.fn(() => Promise.resolve(shown));
    const countPairs = vi.fn(() => Promise.resolve(pairs));
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([{ competitors }]).mockResolvedValueOnce([anchor]), priceComparison: { update },
      productModel: { findUnique: () => Promise.resolve(model) }, competitorMatch: { count: countPairs },
      priceComparisonItem: { findUnique: () => Promise.resolve(item) }, priceComparisonOffer: { upsert, count, deleteMany },
    };
    const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
    return { service: createPriceComparisonsService(db, LOG, ORDERS), upsert, update, deleteMany, count, countPairs };
  }
  const KEY = { comparisonId: 5, itemModelId: 1, modelId: 21 };

  it("keeps the last word on it, over an earlier one too, and marks the comparison changed", async () => {
    for (const isShown of [true, false]) {
      const { service, upsert, update } = dbWithItem({ competitors: ["competitor-a"] });
      await service.setOffer(5, 1, 21, isShown);
      expect(upsert).toHaveBeenCalledExactlyOnceWith({
        where: { comparisonId_itemModelId_modelId: KEY }, create: { ...KEY, isShown }, update: { isShown, decidedAt: expect.any(Date) as Date },
      });
      // Its competitor is chosen with it; one taken off changes no choice
      expect(update).toHaveBeenCalledExactlyOnceWith({
        where: { id: 5 }, data: { updatedAt: expect.any(Date) as Date, ...(isShown ? { competitors: ["competitor-a", "competitor-c"] } : {}) },
      });
    }
  });

  it("refuses a supplier's model, a product off sale or gone, and one past the bound, but takes any of them off", async () => {
    const refused = async (changes: Beside) => {
      const { service, upsert } = dbWithItem(changes);
      const error: unknown = await service.setOffer(5, 1, 21, true).catch((caught: unknown) => caught);
      expect(upsert).not.toHaveBeenCalled();
      return error;
    };
    const offSale = { ...sourceOf("competitor", "competitor-c"), isActive: false };
    expect(await refused({ model: sourceOf("supplier", "midocean") })).toBeInstanceOf(ComparisonInputError);
    expect(await refused({ model: offSale })).toBeInstanceOf(ComparisonNotFound);
    expect(await refused({ model: null })).toBeInstanceOf(ComparisonNotFound);
    expect(await refused({ item: null })).toBeInstanceOf(ComparisonNotFound);
    expect(await refused({ shown: MAX_ADDED_OFFERS })).toBeInstanceOf(ComparisonFull);
    const { service, upsert } = dbWithItem({ model: offSale, shown: MAX_ADDED_OFFERS });
    await service.setOffer(5, 1, 21, false);
    expect(upsert).toHaveBeenCalledOnce();
  });

  it("counts for the bound only others on sale, as one off sale cannot be taken off the screen", async () => {
    const { service, count } = dbWithItem();
    await service.setOffer(5, 1, 21, true);
    expect(count).toHaveBeenCalledExactlyOnceWith({
      where: { comparisonId: 5, itemModelId: 1, isShown: true, modelId: { not: 21 }, model: { isActive: true } },
    });
  });

  it("puts back what a pair gives by forgetting it was taken off, past the bound too, and only while the row has its pairs", async () => {
    const { service, upsert, deleteMany, countPairs } = dbWithItem({ pairs: 1, shown: MAX_ADDED_OFFERS });
    await service.setOffer(5, 1, 21, true);
    expect(countPairs).toHaveBeenCalledExactlyOnceWith({ where: { competitorModelId: 21, modelId: 1 } });
    expect(deleteMany).toHaveBeenCalledExactlyOnceWith({ where: KEY });
    expect(upsert).not.toHaveBeenCalled();
    const alone = dbWithItem({ item: { modelId: 1, isPaired: false }, pairs: 1 });
    await alone.service.setOffer(5, 1, 21, true);
    expect(alone.upsert).toHaveBeenCalledOnce();
  });

  it("never adds a competitor's product beside itself", async () => {
    const { service, upsert } = dbWithItem({ item: { modelId: 21, isPaired: true }, anchor: pairedWith([]) });
    await service.setOffer(5, 21, 21, true);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe("a product with its pairs or alone", () => {
  it("is changed in its comparison alone, which is marked changed", async () => {
    const { service, update, updateMany } = dbWith([1]);
    await service.setPaired(5, 1, false);
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({ where: { comparisonId: 5, modelId: 1 }, data: { isPaired: false } });
    expect(update).toHaveBeenCalledOnce();
    await expect(dbWith([2]).service.setPaired(5, 1, true)).rejects.toThrow(ComparisonNotFound);
  });

  it("makes no second row of one supplier's model", async () => {
    // The product alone beside its supplier's own row, then two products of one model, one of them alone
    for (const [modelIds, anchors] of [[[3, 21], [anchorOf(3), pairedWith([3])]], [[22, 21], [pairedWith([3], 22), pairedWith([3])]]] as const) {
      const { service, updateMany } = dbWith([...modelIds], { anchors: [...anchors], aloneIds: [21] });
      await expect(service.setPaired(5, 21, true)).rejects.toThrow(AlreadyCompared);
      expect(updateMany).not.toHaveBeenCalled();
    }
    // Both alone: the first with its pairs is the only row of the model
    const { service, updateMany } = dbWith([22, 21], { anchors: [pairedWith([3], 22), pairedWith([3])], aloneIds: [22, 21] });
    await service.setPaired(5, 21, true);
    expect(updateMany).toHaveBeenCalledOnce();
  });
});

describe("the list and the changes", () => {
  const DATE = new Date("2026-12-29T10:00:00Z");
  const row = (id: number) => ({ id, name: `№${id}`, quantities: [250], isArchived: false, createdAt: DATE, updatedAt: DATE, _count: { items: 2 } });

  it("counts the products, leaves the archive out unless asked, and says when the list is cut", async () => {
    const findMany = vi.fn(() => Promise.resolve(Array.from({ length: 201 }, (_item, index) => row(index + 1))));
    const service = createPriceComparisonsService({ priceComparison: { findMany } } as unknown as PrismaClient, LOG, ORDERS);
    const list = await service.list(false);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { isArchived: false } }));
    expect(list.comparisons).toHaveLength(200);
    expect(list.isComplete).toBe(false);
    expect(list.comparisons[0]).toEqual({
      id: 1, name: "№1", quantities: [250], products: 2, isArchived: false, createdAt: DATE.toISOString(), updatedAt: DATE.toISOString(),
    });
    await service.list(true);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: {} }));
  });

  it("says when the comparison to change is not there", async () => {
    const service = createPriceComparisonsService({
      priceComparison: { update: () => Promise.reject(prismaError("P2025")) },
    } as unknown as PrismaClient, LOG, ORDERS);
    await expect(service.change(5, { isArchived: true })).rejects.toThrow(ComparisonNotFound);
  });

  it("marks the comparison changed only when a product left it", async () => {
    const update = vi.fn(() => Promise.resolve({}));
    const removing = (count: number, locked: object[] = [{ competitors: [] }]) => {
      const tx = {
        $queryRaw: () => Promise.resolve(locked), priceComparisonItem: { deleteMany: () => Promise.resolve({ count }) }, priceComparison: { update },
      };
      return createPriceComparisonsService({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient, LOG, ORDERS);
    };
    await expect(removing(0).remove(5, 7)).resolves.toBe(false);
    // No such comparison
    await expect(removing(1, []).remove(5, 7)).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
    await expect(removing(1).remove(5, 7)).resolves.toBe(true);
    expect(update).toHaveBeenCalledOnce();
  });
});
