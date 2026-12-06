import { describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { OwnProductExists, OwnProductInputError, OwnProductNotFound } from "./errors.js";
import { assembleOwnProducts, createOwnProductsService, type LinkedModelRow, type OwnProduct } from "./store.js";

// config.ts reads DATABASE_URL on import, through the catalogue's reads of the card (assortment.ts)
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const row = (ownProductId: number, modelId: number): LinkedModelRow => ({
  ownProductId, modelId, type: "same", sourceCode: "axpol", sourceName: "Axpol", sourceKind: "supplier", code: `V${modelId}`, name: "Mug",
  category: ["DRINKWARE", "mugs"], isActive: true, photoUrl: "https://files.axpol.com/a.jpg", photoThumbSha256: "cd".repeat(32),
});
const product = (id: number): OwnProduct => ({ id, name: `Товар ${id}`, code: null });

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "7.10.0" });
}

describe("assembleOwnProducts", () => {
  it("puts each link under its product, in the order read, and keeps a product with no links", () => {
    const list = assembleOwnProducts([product(2), product(1)], [row(1, 7), row(1, 9)]);
    expect(list.isComplete).toBe(true);
    expect(list.products.map((each) => each.links.map((link) => link.modelId))).toEqual([[], [7, 9]]);
    expect(list.products[1]?.links[0]).toEqual({
      modelId: 7, type: "same", source: { code: "axpol", name: "Axpol" }, code: "V7", name: "Mug",
      category: ["DRINKWARE", "mugs"], isActive: true, photoUrl: "https://files.axpol.com/a.jpg",
      photoThumbUrl: `/api/photos/stored/${"cd".repeat(32)}.webp`,
    });
  });

  it("shows a competitor's photo only as our copy", () => {
    const list = assembleOwnProducts([product(1)], [{ ...row(1, 7), sourceKind: "competitor", photoUrl: "https://shop.example/a.jpg" }]);
    expect(list.products[0]?.links[0]?.photoUrl).toBe(`/api/photos/stored/${"cd".repeat(32)}.webp`);
  });

  it("shows a model with no English category with an empty path", () => {
    const list = assembleOwnProducts([product(1)], [{ ...row(1, 7), category: null }]);
    expect(list.products[0]?.links[0]?.category).toEqual([]);
  });

  it("says when the products or the links went past what the list holds", () => {
    const products = Array.from({ length: 501 }, (_item, index) => product(index + 1));
    const tooManyProducts = assembleOwnProducts(products, []);
    expect(tooManyProducts.products).toHaveLength(500);
    expect(tooManyProducts.isComplete).toBe(false);
    const links = Array.from({ length: 5001 }, (_item, index) => row(1, index + 1));
    const tooManyLinks = assembleOwnProducts([product(1)], links);
    expect(tooManyLinks.products[0]?.links).toHaveLength(5000);
    expect(tooManyLinks.isComplete).toBe(false);
  });
});

describe("the service", () => {
  const dbWith = (tables: Record<string, unknown>) => tables as unknown as PrismaClient;

  it("reads the links of the listed products only, one query however many there are", async () => {
    const queryRaw = vi.fn(() => Promise.resolve([row(1, 7)]));
    const findMany = vi.fn(() => Promise.resolve(Array.from({ length: 501 }, (_item, index) => product(501 - index))));
    const list = await createOwnProductsService(dbWith({ ownProduct: { findMany }, $queryRaw: queryRaw })).list();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isArchived: false } }));
    expect(queryRaw).toHaveBeenCalledOnce();
    const ids = (queryRaw.mock.calls[0] as unknown[]).slice(1).find(Array.isArray) as number[];
    expect(ids).toHaveLength(500);
    expect(ids).not.toContain(1);
    expect(list.isComplete).toBe(false);
  });

  it("answers OwnProductExists to a name or code taken, and passes other errors on", async () => {
    const taken = dbWith({ ownProduct: { create: () => Promise.reject(prismaError("P2002")) } });
    await expect(createOwnProductsService(taken).create({ name: "Кружка", code: null })).rejects.toThrow(OwnProductExists);
    const failure = new Error("connection lost");
    const broken = dbWith({ ownProduct: { create: () => Promise.reject(failure) } });
    await expect(createOwnProductsService(broken).create({ name: "Кружка", code: null })).rejects.toBe(failure);
  });

  it("writes a link by its pair, so a repeat only sets the type", async () => {
    const upsert = vi.fn(() => Promise.resolve({}));
    await createOwnProductsService(dbWith({ ownProductLink: { upsert } })).link(1, 7, "analog");
    expect(upsert).toHaveBeenCalledWith({
      where: { ownProductId_modelId: { ownProductId: 1, modelId: 7 } },
      create: { ownProductId: 1, modelId: 7, type: "analog" },
      update: { type: "analog" },
    });
  });

  it("answers OwnProductNotFound to a link whose own product or model is not there, and passes other errors on", async () => {
    const missing = dbWith({ ownProductLink: { upsert: () => Promise.reject(prismaError("P2003")) } });
    await expect(createOwnProductsService(missing).link(1, 7, "same")).rejects.toThrow(OwnProductNotFound);
    const failure = prismaError("P2024");
    const broken = dbWith({ ownProductLink: { upsert: () => Promise.reject(failure) } });
    await expect(createOwnProductsService(broken).link(1, 7, "same")).rejects.toBe(failure);
  });

  it("tells whether an unlink removed a row, and takes the model off the cover in the same transaction", async () => {
    const unlinkWith = async (count: number) => {
      const deleteMany = vi.fn(() => ({ count }));
      const updateMany = vi.fn(() => ({ count: 0 }));
      const transaction = vi.fn((steps: unknown[]) => Promise.resolve(steps));
      const db = dbWith({ ownProductLink: { deleteMany }, ownProduct: { updateMany }, $transaction: transaction });
      const isRemoved = await createOwnProductsService(db).unlink(1, 7);
      expect(transaction).toHaveBeenCalledOnce();
      expect(updateMany).toHaveBeenCalledWith({ where: { id: 1, coverModelId: 7 }, data: { coverModelId: null } });
      return isRemoved;
    };
    await expect(unlinkWith(1)).resolves.toBe(true);
    await expect(unlinkWith(0)).resolves.toBe(false);
  });

  it("gives the links of models with the own product's name", async () => {
    const findMany = vi.fn(() => Promise.resolve([{ modelId: 7, ownProductId: 1, type: "same", ownProduct: { name: "Кружка" } }]));
    const links = await createOwnProductsService(dbWith({ ownProductLink: { findMany } })).linksOfModels([7, 9]);
    expect(links).toEqual([{ modelId: 7, ownProductId: 1, type: "same", ownProductName: "Кружка" }]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { modelId: { in: [7, 9] }, ownProduct: { isArchived: false } }, take: 1000,
    }));
  });
});

describe("a change", () => {
  const dbWith = (tables: Record<string, unknown>) => tables as unknown as PrismaClient;
  const changing = (overrides: Record<string, unknown> = {}) => {
    const update = vi.fn(() => Promise.resolve({ id: 1 }));
    const tables = {
      ownProduct: { update, findUnique: vi.fn(() => Promise.resolve({ id: 1 })) },
      ownProductLink: { findUnique: vi.fn(() => Promise.resolve({ modelId: 7 })) },
      category: { findFirst: vi.fn(() => Promise.resolve({ id: 12 })) },
      ...overrides,
    };
    return { service: createOwnProductsService(dbWith(tables)), update, tables };
  };

  it("writes the fields given, a category by its id, and a cover linked to the product", async () => {
    const { service, update, tables } = changing();
    await service.change(1, { name: "Кружка", category: "drinkware.mugs", coverModelId: 7, isArchived: true });
    expect(tables.category.findFirst).toHaveBeenCalledWith({
      where: { code: "drinkware.mugs", isActive: true, parentId: { not: null } }, select: { id: true },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 1 }, data: { name: "Кружка", categoryId: 12, coverModelId: 7, isArchived: true }, select: { id: true },
    });
  });

  it("clears the category and the cover without reading them", async () => {
    const { service, update, tables } = changing();
    await service.change(1, { category: null, coverModelId: null });
    expect(tables.category.findFirst).not.toHaveBeenCalled();
    expect(tables.ownProductLink.findUnique).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { categoryId: null, coverModelId: null } }));
  });

  it("refuses a group or a category not on the list, and a cover not linked, without writing", async () => {
    const noCategory = changing({ category: { findFirst: () => Promise.resolve(null) } });
    await expect(noCategory.service.change(1, { category: "drinkware" })).rejects.toThrow(OwnProductInputError);
    expect(noCategory.update).not.toHaveBeenCalled();
    const notLinked = changing({ ownProductLink: { findUnique: () => Promise.resolve(null) } });
    await expect(notLinked.service.change(1, { coverModelId: 9 })).rejects.toThrow(OwnProductInputError);
    expect(notLinked.update).not.toHaveBeenCalled();
  });

  it("answers OwnProductNotFound to a product not there, OwnProductExists to a name taken", async () => {
    const noProduct = changing({ ownProduct: { findUnique: () => Promise.resolve(null), update: vi.fn() } });
    await expect(noProduct.service.change(1, { coverModelId: 7 })).rejects.toThrow(OwnProductNotFound);
    const gone = changing({ ownProduct: { update: () => Promise.reject(prismaError("P2025")) } });
    await expect(gone.service.change(1, { name: "Кружка" })).rejects.toThrow(OwnProductNotFound);
    const taken = changing({ ownProduct: { update: () => Promise.reject(prismaError("P2002")) } });
    await expect(taken.service.change(1, { code: "K-1" })).rejects.toThrow(OwnProductExists);
  });
});
