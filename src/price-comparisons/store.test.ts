import { describe, expect, it, vi } from "vitest";
import type { ModelMatches } from "../catalog/matches.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { ComparisonFull, ComparisonNotFound } from "./errors.js";
import { createPriceComparisonsService, MAX_ITEMS } from "./store.js";
import type { AnchorRow } from "./table.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const matches = vi.hoisted(() => ({ read: vi.fn<() => Promise<ModelMatches>>() }));
vi.mock("../catalog/matches.js", () => ({ readMatches: matches.read }));

const LOG = { error: vi.fn() };
const ORDERS = { canCollect: () => Promise.resolve(true) };
const supplier = (modelId: number) => ({ modelId, source: { code: "midocean", name: "Midocean" }, code: `MO${modelId}`, name: "Mug", isManual: false });
const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "7.10.0" });

const anchorOf = (modelId: number): AnchorRow => ({ modelId, sourceKind: "supplier", supplierIds: [] });

// A comparison holding these products, suppliers' unless told; locked: the row the insert waits for
function dbWith(modelIds: number[], {
  locked = [{ id: 5 }], anchors = modelIds.map(anchorOf), create = vi.fn(() => Promise.resolve({})),
} = {}) {
  const update = vi.fn(() => Promise.resolve({}));
  const tx = {
    $queryRaw: vi.fn().mockResolvedValueOnce(locked).mockResolvedValueOnce(anchors), priceComparison: { update },
    priceComparisonItem: { findMany: () => Promise.resolve(modelIds.map((modelId) => ({ modelId }))), create },
  };
  const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
  return { service: createPriceComparisonsService(db, LOG, ORDERS), create, update };
}

describe("adding a product", () => {
  it("keeps a supplier's model as it is and marks the comparison changed", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create, update } = dbWith([1]);
    await expect(service.add(5, 7)).resolves.toEqual({ isAdded: true, modelId: 7, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 7 } });
    expect(update).toHaveBeenCalledOnce();
  });

  it("keeps the supplier's model of a competitor's product with a single pair", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [supplier(3)], removed: [] });
    const { service, create } = dbWith([]);
    await expect(service.add(5, 21)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: { comparisonId: 5, modelId: 3 } });
  });

  it("asks which model when the competitor's product is several suppliers', and adds nothing", async () => {
    const suppliers = [supplier(3), supplier(4)];
    matches.read.mockResolvedValue({ competitors: [], suppliers, removed: [] });
    const { service, create } = dbWith([]);
    await expect(service.add(5, 21)).resolves.toEqual({ isAdded: false, suppliers });
    expect(create).not.toHaveBeenCalled();
  });

  it("adds a product once, a full comparison's own product too", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create, update } = dbWith(Array.from({ length: MAX_ITEMS }, (_item, index) => index + 1));
    await expect(service.add(5, 7)).resolves.toEqual({ isAdded: true, modelId: 7, isNew: false });
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("does not add a supplier's model beside a competitor's product paired with it since", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const paired = (supplierIds: number[]): AnchorRow[] => [{ modelId: 21, sourceKind: "competitor", supplierIds }];
    const { service, create } = dbWith([21], { anchors: paired([3]) });
    await expect(service.add(5, 3)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: false });
    expect(create).not.toHaveBeenCalled();
    // Several pairs: the kept product stays itself, so the model is a row of its own
    await expect(dbWith([21], { anchors: paired([3, 4]) }).service.add(5, 3)).resolves.toEqual({ isAdded: true, modelId: 3, isNew: true });
  });

  it("refuses a product past the bound", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    const { service, create } = dbWith(Array.from({ length: MAX_ITEMS }, (_item, index) => index + 1));
    await expect(service.add(5, 100)).rejects.toThrow(ComparisonFull);
    expect(create).not.toHaveBeenCalled();
  });

  it("says when the comparison or the product is not there, and passes other errors on", async () => {
    matches.read.mockResolvedValue({ competitors: [], suppliers: [], removed: [] });
    await expect(dbWith([], { locked: [] }).service.add(5, 7)).rejects.toThrow(ComparisonNotFound);
    await expect(dbWith([], { create: vi.fn(() => Promise.reject(prismaError("P2003"))) }).service.add(5, 7)).rejects.toThrow(ComparisonNotFound);
    await expect(dbWith([], { create: vi.fn(() => Promise.reject(new Error("down"))) }).service.add(5, 7)).rejects.toThrow("down");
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
    const updateMany = vi.fn(() => Promise.resolve({ count: 1 }));
    const dbRemoving = (count: number) => ({
      priceComparisonItem: { deleteMany: () => Promise.resolve({ count }) }, priceComparison: { updateMany },
    }) as unknown as PrismaClient;
    await expect(createPriceComparisonsService(dbRemoving(0), LOG, ORDERS).remove(5, 7)).resolves.toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
    await expect(createPriceComparisonsService(dbRemoving(1), LOG, ORDERS).remove(5, 7)).resolves.toBe(true);
    expect(updateMany).toHaveBeenCalledOnce();
  });
});
