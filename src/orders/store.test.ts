import { describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { OrderConflict, OrderNotFound } from "./errors.js";
import { listPriceOf } from "./product.js";
import { createOrdersService } from "./store.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const decimal = (value: string) => new Prisma.Decimal(value);
const SCALE = [{ currency: "EUR", steps: [{ minQuantity: 50, amount: "2.0000" }, { minQuantity: 250, amount: "1.5000" }] }];
const AT = { orderId: 12, itemId: 1, quantityId: 5 };

describe("listPriceOf", () => {
  const readAt = new Date("2026-12-31T10:00:00Z");
  it("takes the step that holds for the quantity", () => {
    expect(listPriceOf(SCALE, 249, readAt)).toEqual({ listPrice: "2.0000", listCurrency: "EUR", listMinimum: null, listReadAt: readAt });
    expect(listPriceOf(SCALE, 250, readAt)).toMatchObject({ listPrice: "1.5000" });
    expect(listPriceOf(SCALE, 9000, readAt)).toMatchObject({ listPrice: "1.5000" });
  });
  it("has no price below the list's first step, and says where it starts; none at all with no list", () => {
    expect(listPriceOf(SCALE, 49, readAt)).toEqual({ listPrice: null, listCurrency: null, listMinimum: 50, listReadAt: readAt });
    expect(listPriceOf([], 100, readAt)).toEqual({ listPrice: null, listCurrency: null, listMinimum: null, listReadAt: readAt });
  });
});

interface Listed {
  price: string | null;
  currency: string;
  steps?: { minQuantity: number; amount: string }[];
}

interface Options {
  // How many the product has, after a removal too
  quantitiesLeft?: number;
  // How many products the order has
  items?: number;
  variant?: { id: number; modelId: number } | null;
  // What somebody else changes the quantity to while this change waits for the order
  changedMeanwhile?: number;
  // Of our stock, by the models linked to it
  linkedModelId?: number;
}

const SUPPLIER_PRODUCT = {
  variantId: 9, sku: "T1-01", color: "weiß", size: null, code: "T1", name: "Tasse", supplierName: "Supplier", photoUrl: null, thumbSha256: null,
};

// Order 12 with product 1 (variant 9 of model 3) and its quantity 5 of 100 pieces; records what is written
function fakeDb(listed: Listed, { quantitiesLeft = 1, items = 1, variant = { id: 9, modelId: 3 }, changedMeanwhile, linkedModelId = 3 }: Options = {}) {
  const written: unknown[] = [];
  let quantity = 100;
  const isAt = (where: { id?: number; itemId?: number; orderId?: number }) => (where.id ?? 5) !== 404 && (where.orderId ?? 12) === 12;
  const variants = [{
    id: 9, modelId: 3, sku: "T1-01", price: listed.price, currency: listed.price === null ? null : listed.currency,
    priceMinQuantity: listed.price === null ? null : 1, priceSteps: listed.steps ?? [],
  }, { id: 10, modelId: 3, sku: "T1-02", price: "9.0000", currency: "EUR", priceMinQuantity: 1, priceSteps: [] }];
  const order = {
    id: 12, status: "open", vatPercent: decimal("19"), createdAt: new Date(), updatedAt: new Date(), client: { kind: "organisation" }, items: [],
  };
  const write = (args: { data: unknown }) => {
    written.push(args.data);
    return Promise.resolve({ id: 1 });
  };
  const db = {
    // readFreshRuns, readVariantSnapshot, readVariants
    $queryRaw: (strings: TemplateStringsArray) => {
      const sql = strings.join("");
      return Promise.resolve(sql.includes("FROM sync_run") ? [] : sql.includes("supplierName") ? [SUPPLIER_PRODUCT] : variants);
    },
    ownProduct: {
      findFirst: ({ where: { links } }: { where: { links?: { some: { modelId: number } } } }) =>
        Promise.resolve(links && links.some.modelId !== linkedModelId ? null : { name: "Unsere Tasse", code: null }),
    },
    documentSettings: { findUniqueOrThrow: () => Promise.resolve({ vatPercent: decimal("19"), markupPercent: decimal("40") }) },
    client: { findUnique: ({ where }: { where: { id: number } }) => Promise.resolve(where.id === 7 ? { id: 7 } : null) },
    clientOrder: {
      // The order is held from here
      updateMany: ({ where }: { where: { id: number } }) => {
        quantity = changedMeanwhile ?? quantity;
        return Promise.resolve({ count: where.id === 12 ? 1 : 0 });
      },
      findUnique: () => Promise.resolve(order), create: write, update: write,
    },
    clientOrderItem: {
      findFirst: ({ where }: { where: { id: number; orderId: number } }) => Promise.resolve(isAt(where) ? { variant } : null),
      count: () => Promise.resolve(items), create: write,
    },
    clientOrderQuantity: {
      findFirst: ({ where }: { where: { id: number } }) => Promise.resolve(isAt(where) ? { quantity } : null),
      count: () => Promise.resolve(quantitiesLeft), create: write,
      update: write,
      deleteMany: ({ where }: { where: { id: number } }) => Promise.resolve({ count: isAt(where) ? 1 : 0 }),
    },
    $transaction: (work: (tx: unknown) => unknown): unknown => work(db),
  };
  return { service: createOrdersService(db as unknown as PrismaClient), written };
}

describe("createOrdersService", () => {
  it("gives a new order the VAT of the settings, and refuses a client it does not have", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await service.create(7);
    expect(written).toEqual([{ clientId: 7, vatPercent: decimal("19") }]);
    await expect(service.create(8)).rejects.toThrow(OrderNotFound);
    await expect(service.change(12, { clientId: 8 })).rejects.toThrow(OrderNotFound);
    await expect(service.change(13, { status: "done" })).rejects.toThrow(OrderNotFound);
    expect(written).toHaveLength(1);
  });

  it("reads the price list for another quantity alone, of the item's own variant, and leaves a typed price", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await service.changeQuantity(AT, { printCost: "0.3" });
    // As it is: the price stays as it was taken
    await service.changeQuantity(AT, { quantity: 100 });
    await service.changeQuantity(AT, { quantity: 250 });
    expect(written.slice(0, 2)).toEqual([{ printCost: "0.3" }, { quantity: 100 }]);
    expect(written[2]).toMatchObject({ quantity: 250, listPrice: "2.0000", listCurrency: "EUR", listMinimum: null });
    expect(written[2]).not.toHaveProperty("purchasePrice");
  });

  it("puts the list's price of now in place of the typed one when asked, and only then", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await service.takeListPrice(AT);
    expect(written[0]).toMatchObject({ purchasePrice: null, listPrice: "2.0000" });
    // A typed price taken away: the price kept holds again, nothing is read
    await service.changeQuantity(AT, { purchasePrice: null });
    expect(written[1]).toEqual({ purchasePrice: null });
  });

  it("loses no price when the list has none to take: off sale, in another currency, or no supplier", async () => {
    for (const [listed, options] of [
      [{ price: null, currency: "EUR" }, {}], [{ price: "2.0000", currency: "PLN" }, {}], [{ price: "2.0000", currency: "EUR" }, { variant: null }],
    ] as const) {
      const { service, written } = fakeDb(listed, options);
      await expect(service.takeListPrice(AT)).rejects.toThrow(OrderConflict);
      expect(written).toEqual([]);
    }
  });

  it("takes the price for as many as there are by the write, not by the press", async () => {
    const listed = { price: "2.0000", currency: "EUR", steps: [{ minQuantity: 250, amount: "1.5000" }] };
    const taken = fakeDb(listed, { changedMeanwhile: 250 });
    await taken.service.takeListPrice(AT);
    expect(taken.written[0]).toMatchObject({ purchasePrice: null, listPrice: "1.5000" });
    // Back to 100, which somebody has made 250 of: the price goes back with it
    const changed = fakeDb(listed, { changedMeanwhile: 250 });
    await changed.service.changeQuantity(AT, { quantity: 100 });
    expect(changed.written[0]).toMatchObject({ quantity: 100, listPrice: "2.0000" });
  });

  it("adds a supplier's product with each quantity at its own step of the list", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR", steps: [{ minQuantity: 250, amount: "1.5000" }] });
    await service.addItem(12, { ownProductId: null, variant: { modelId: 3, sku: "T1-01" }, quantities: [100, 500] });
    expect(written[0]).toMatchObject({
      orderId: 12, ownProductId: null, variantId: 9, name: "Tasse", code: "T1", sku: "T1-01", supplierName: "Supplier",
      quantities: { create: [{ quantity: 100, listPrice: "2.0000", markupPercent: decimal("40") }, { quantity: 500, listPrice: "1.5000" }] },
    });
  });

  it("adds our product under its own name, bought as a model linked to it or as none", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await service.addItem(12, { ownProductId: 4, variant: { modelId: 3, sku: "T1-01" }, quantities: [100] });
    await service.addItem(12, { ownProductId: 4, variant: null, quantities: [100] });
    expect(written[0]).toMatchObject({ ownProductId: 4, variantId: 9, name: "Unsere Tasse", code: "T1" });
    expect(written[1]).toMatchObject({
      ownProductId: 4, variantId: null, name: "Unsere Tasse", code: null, quantities: { create: [{ quantity: 100, listPrice: null, listReadAt: null }] },
    });
    const other = fakeDb({ price: "2.0000", currency: "EUR" }, { linkedModelId: 8 });
    await expect(other.service.addItem(12, { ownProductId: 4, variant: { modelId: 3, sku: "T1-01" }, quantities: [100] })).rejects.toThrow(OrderNotFound);
    expect(other.written).toEqual([]);
  });

  it("adds nothing to a full order", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" }, { items: 50 });
    await expect(service.addItem(12, { ownProductId: 4, variant: null, quantities: [100] })).rejects.toThrow(OrderConflict);
    expect(written).toEqual([]);
  });

  it("starts a quantity with the default markup, and stops at the bounds", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await service.addQuantity(AT, 500);
    expect(written[0]).toMatchObject({ itemId: 1, quantity: 500, markupPercent: decimal("40"), listPrice: "2.0000" });
    await expect(fakeDb({ price: null, currency: "EUR" }, { quantitiesLeft: 10 }).service.addQuantity(AT, 500)).rejects.toThrow(OrderConflict);
    await expect(fakeDb({ price: null, currency: "EUR" }, { quantitiesLeft: 0 }).service.removeQuantity(AT)).rejects.toThrow(OrderConflict);
  });

  it("finds nothing of another order", async () => {
    const { service, written } = fakeDb({ price: "2.0000", currency: "EUR" });
    await expect(service.changeQuantity({ ...AT, quantityId: 404 }, { quantity: 5 })).rejects.toThrow(OrderNotFound);
    await expect(service.changeQuantity({ ...AT, quantityId: 404 }, { printCost: "1" })).rejects.toThrow(OrderNotFound);
    await expect(service.takeListPrice({ ...AT, quantityId: 404 })).rejects.toThrow(OrderNotFound);
    await expect(service.addQuantity({ ...AT, itemId: 404 }, 5)).rejects.toThrow(OrderNotFound);
    await expect(service.removeQuantity({ ...AT, quantityId: 404 })).rejects.toThrow(OrderNotFound);
    expect(written).toEqual([]);
  });
});
