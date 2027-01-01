// The orders of the clients (stage 10, step 2, docs/integrations.md, «Замовлення»; owner's decisions 2026-12-31). Every
// change answers with the order as it is after it, its sums computed anew (src/orders/card.ts).
import { escapeLike } from "../catalog/request.js";
import { CLIENT_SELECT, clientHasWord } from "../clients/store.js";
import { today } from "../documents/days.js";
import { readPriceDefaults } from "../documents/settings.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { OfferContent } from "../offers/content.js";
import { prismaCode } from "../own-products/store.js";
import { type OrderCard, orderCard, type OrderSummary, orderSummary } from "./card.js";
import { OrderConflict, OrderNotFound } from "./errors.js";
import { ORDER_CURRENCY } from "./pricing.js";
import { type ListPrice, listPriceOf, NO_LIST_PRICE, readPriceList, readSnapshot } from "./product.js";
import {
  type ItemChange, MAX_QUANTITIES, type NewItem, type OrderChange, type OrderItemParams, orderNumberOf, type OrderQuantityParams,
  type OrdersQuery, type QuantityChange,
} from "./request.js";

export const ORDERS_PAGE_SIZE = 50;
// More would not be read on a screen or in an offer
export const MAX_ITEMS = 50;
const UNIQUE_VIOLATION = "P2002";
// One before the delivery and one after it (src/invoices/store.ts)
const MAX_INVOICES = 2;

export interface OrdersPage {
  total: number;
  page: number;
  pageSize: number;
  items: OrderSummary[];
}

export interface OrdersService {
  // The newest first
  page(query: OrdersQuery): Promise<OrdersPage>;
  // Each below: OrderNotFound for the order or what it names. create, change: for the client too
  create(clientId: number): Promise<OrderCard>;
  order(id: number): Promise<OrderCard>;
  change(id: number, change: OrderChange): Promise<OrderCard>;
  // OrderConflict past MAX_ITEMS
  addItem(id: number, item: NewItem): Promise<OrderCard>;
  changeItem(at: OrderItemParams, change: ItemChange): Promise<OrderCard>;
  removeItem(at: OrderItemParams): Promise<OrderCard>;
  // OrderConflict: the quantity is there already, or there are MAX_QUANTITIES
  addQuantity(at: OrderItemParams, quantity: number): Promise<OrderCard>;
  // OrderConflict: the quantity is there already
  changeQuantity(at: OrderQuantityParams, change: QuantityChange): Promise<OrderCard>;
  // The purchase price of the supplier's list as it is now, in place of the one kept or typed. OrderConflict: it has none
  takeListPrice(at: OrderQuantityParams): Promise<OrderCard>;
  // OrderConflict: it is the product's only one
  removeQuantity(at: OrderQuantityParams): Promise<OrderCard>;
}

const ITEMS = {
  orderBy: { id: "asc" },
  select: {
    id: true, ownProductId: true, name: true, code: true, supplierName: true, sku: true, color: true, size: true, photoUrl: true,
    thumbSha256: true, discountPercent: true, variant: { select: { modelId: true } },
    quantities: {
      orderBy: { quantity: "asc" },
      select: {
        id: true, quantity: true, listPrice: true, listCurrency: true, listMinimum: true, listReadAt: true, purchasePrice: true,
        printCost: true, otherCost: true, markupPercent: true, netPrice: true,
      },
    },
  },
} as const satisfies Prisma.ClientOrder$itemsArgs;

const SELECT = {
  id: true, status: true, vatPercent: true, createdAt: true, updatedAt: true, client: { select: CLIENT_SELECT }, items: ITEMS,
} as const satisfies Prisma.ClientOrderSelect;

const SUMMARY_SELECT = {
  ...SELECT, approval: { select: { quantities: true, offer: { select: { number: true, content: true } } } },
  confirmations: { orderBy: { id: "desc" }, take: 1, select: { number: true } },
  deliveryNotes: { orderBy: { id: "desc" }, take: 1, select: { number: true } },
  invoices: { orderBy: { id: "asc" }, take: MAX_INVOICES, select: { number: true, kind: true, gross: true, dueOn: true, payments: { select: { amount: true } } } },
} as const satisfies Prisma.ClientOrderSelect;

type SummaryRead = Prisma.ClientOrderGetPayload<{ select: typeof SUMMARY_SELECT }>;

function summaryOf({ approval, ...row }: SummaryRead, day: string): OrderSummary {
  // Written by the app alone, in this shape
  const approved = approval && { ...approval.offer, content: approval.offer.content as unknown as OfferContent, quantities: approval.quantities };
  return orderSummary({ ...row, approval: approved }, day);
}

function whereOf({ words, status }: OrdersQuery): Prisma.ClientOrderWhereInput {
  return {
    ...(status === null ? {} : { status }),
    AND: words.map((word) => {
      const number = orderNumberOf(word);
      const has = { contains: escapeLike(word), mode: "insensitive" } as const;
      return {
        OR: [
          ...(number === null ? [] : [{ id: number }]), { client: clientHasWord(word) },
          { items: { some: { OR: [{ name: has }, { code: has }, { sku: has }] } } },
        ],
      };
    }),
  };
}

export async function readOrder(db: Prisma.TransactionClient, id: number): Promise<OrderCard> {
  const row = await db.clientOrder.findUnique({ where: { id }, select: SELECT });
  if (!row) throw new OrderNotFound("no such order");
  return orderCard(row);
}

// Holds the order until the commit and marks it changed
export async function holdOrder(tx: Prisma.TransactionClient, id: number): Promise<void> {
  const { count } = await tx.clientOrder.updateMany({ where: { id }, data: { updatedAt: new Date() } });
  if (!count) throw new OrderNotFound("no such order");
}

// One change of an order at a time, so two presses at once cannot go past its bounds
function withOrderLocked(db: PrismaClient, id: number, work: (tx: Prisma.TransactionClient) => Promise<void>): Promise<OrderCard> {
  return db.$transaction(async (tx) => {
    await holdOrder(tx, id);
    await work(tx);
    return readOrder(tx, id);
  });
}

async function checkClient(db: Prisma.TransactionClient, clientId: number): Promise<void> {
  if (!await db.client.findUnique({ where: { id: clientId }, select: { id: true } })) throw new OrderNotFound("no such client");
}

const itemWhere = ({ orderId, itemId }: OrderItemParams) => ({ id: itemId, orderId });
const quantityWhere = ({ orderId, itemId, quantityId }: OrderQuantityParams) => ({ id: quantityId, itemId, item: { orderId } });

type PriceList = (quantity: number) => ListPrice;

async function priceListOf(db: PrismaClient, variant: { id: number; modelId: number }): Promise<PriceList> {
  const readAt = new Date();
  const scales = await readPriceList(db, variant);
  return (quantity) => listPriceOf(scales, quantity, readAt);
}

// Of a product of the order, read before the order is held for the write; null: it has no supplier
async function priceListAt(db: PrismaClient, at: OrderItemParams): Promise<PriceList | null> {
  const item = await db.clientOrderItem.findFirst({ where: itemWhere(at), select: { variant: { select: { id: true, modelId: true } } } });
  if (!item) throw new OrderNotFound("no such product in the order");
  return item.variant && priceListOf(db, item.variant);
}

async function twiceAsConflict(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    if (prismaCode(error) === UNIQUE_VIOLATION) throw new OrderConflict("the product has this quantity already");
    throw error;
  }
}

async function addItem(db: PrismaClient, id: number, item: NewItem): Promise<OrderCard> {
  // Read before the transaction, which holds the order for the write alone
  const [snapshot, { markupPercent }] = await Promise.all([readSnapshot(db, item), readPriceDefaults(db)]);
  const priceList = snapshot.variantId !== null && item.variant
    ? await priceListOf(db, { id: snapshot.variantId, modelId: item.variant.modelId }) : null;
  const quantities = item.quantities.map((quantity) => ({ quantity, markupPercent, ...(priceList?.(quantity) ?? NO_LIST_PRICE) }));
  return withOrderLocked(db, id, async (tx) => {
    if (await tx.clientOrderItem.count({ where: { orderId: id } }) >= MAX_ITEMS) throw new OrderConflict(`an order holds at most ${MAX_ITEMS} products`);
    await tx.clientOrderItem.create({ data: { orderId: id, ...snapshot, quantities: { create: quantities } }, select: { id: true } });
  });
}

async function addQuantity(db: PrismaClient, at: OrderItemParams, quantity: number): Promise<OrderCard> {
  const [priceList, { markupPercent }] = await Promise.all([priceListAt(db, at), readPriceDefaults(db)]);
  return withOrderLocked(db, at.orderId, async (tx) => {
    const { itemId } = at;
    if (!await tx.clientOrderItem.count({ where: itemWhere(at) })) throw new OrderNotFound("no such product in the order");
    if (await tx.clientOrderQuantity.count({ where: { itemId } }) >= MAX_QUANTITIES) {
      throw new OrderConflict(`a product has at most ${MAX_QUANTITIES} quantities`);
    }
    const data = { itemId, quantity, markupPercent, ...(priceList?.(quantity) ?? NO_LIST_PRICE) };
    await twiceAsConflict(tx.clientOrderQuantity.create({ data, select: { id: true } }));
  });
}

// dataOf: from how many there are now. Read while the order is held: a price of the list must not land on a quantity
// somebody has just changed
function writeQuantity(
  db: PrismaClient, at: OrderQuantityParams, dataOf: (quantity: number) => Prisma.ClientOrderQuantityUncheckedUpdateInput,
): Promise<OrderCard> {
  return withOrderLocked(db, at.orderId, async (tx) => {
    const kept = await tx.clientOrderQuantity.findFirst({ where: quantityWhere(at), select: { quantity: true } });
    if (!kept) throw new OrderNotFound("no such quantity in the order");
    await twiceAsConflict(tx.clientOrderQuantity.update({ where: { id: at.quantityId }, data: dataOf(kept.quantity), select: { id: true } }));
  });
}

// Another quantity has another price in the list; one sent as it is keeps the price as it was taken
async function changeQuantity(db: PrismaClient, at: OrderQuantityParams, change: QuantityChange): Promise<OrderCard> {
  const { quantity } = change;
  const priceList = quantity === undefined ? null : await priceListAt(db, at);
  return writeQuantity(db, at, (kept) => ({ ...change, ...(quantity !== undefined && quantity !== kept ? priceList?.(quantity) : {}) }));
}

async function takeListPrice(db: PrismaClient, at: OrderQuantityParams): Promise<OrderCard> {
  const priceList = await priceListAt(db, at);
  return writeQuantity(db, at, (kept) => {
    const list = priceList?.(kept);
    // Refused before anything is lost: the price typed, or the one kept of a product off sale by now
    if (list?.listCurrency !== ORDER_CURRENCY) throw new OrderConflict(`the price list has no price in ${ORDER_CURRENCY} for this quantity`);
    return { purchasePrice: null, ...list };
  });
}

export function createOrdersService(db: PrismaClient): OrdersService {
  return {
    async page(query) {
      const where = whereOf(query);
      const [total, rows] = await db.$transaction([
        db.clientOrder.count({ where }),
        db.clientOrder.findMany({
          where, select: SUMMARY_SELECT, orderBy: { id: "desc" }, skip: (query.page - 1) * ORDERS_PAGE_SIZE, take: ORDERS_PAGE_SIZE,
        }),
      ]);
      return { total, page: query.page, pageSize: ORDERS_PAGE_SIZE, items: rows.map((row) => summaryOf(row, today())) };
    },

    create: (clientId) => db.$transaction(async (tx) => {
      await checkClient(tx, clientId);
      const { vatPercent } = await readPriceDefaults(tx);
      const { id } = await tx.clientOrder.create({ data: { clientId, vatPercent }, select: { id: true } });
      return readOrder(tx, id);
    }),

    order: (id) => readOrder(db, id),

    change: (id, change) => withOrderLocked(db, id, async (tx) => {
      if (change.clientId !== undefined) await checkClient(tx, change.clientId);
      await tx.clientOrder.update({ where: { id }, data: change, select: { id: true } });
    }),

    addItem: (id, item) => addItem(db, id, item),

    changeItem: (at, change) => withOrderLocked(db, at.orderId, async (tx) => {
      const { count } = await tx.clientOrderItem.updateMany({ where: itemWhere(at), data: change });
      if (!count) throw new OrderNotFound("no such product in the order");
    }),

    removeItem: (at) => withOrderLocked(db, at.orderId, async (tx) => {
      const { count } = await tx.clientOrderItem.deleteMany({ where: itemWhere(at) });
      if (!count) throw new OrderNotFound("no such product in the order");
    }),

    addQuantity: (at, quantity) => addQuantity(db, at, quantity),
    changeQuantity: (at, change) => changeQuantity(db, at, change),
    takeListPrice: (at) => takeListPrice(db, at),

    removeQuantity: (at) => withOrderLocked(db, at.orderId, async (tx) => {
      const { count } = await tx.clientOrderQuantity.deleteMany({ where: quantityWhere(at) });
      if (!count) throw new OrderNotFound("no such quantity in the order");
      // Rolled back: the product would be in the order with nothing ordered of it
      if (!await tx.clientOrderQuantity.count({ where: { itemId: at.itemId } })) throw new OrderConflict("a product has at least one quantity");
    }),
  };
}
