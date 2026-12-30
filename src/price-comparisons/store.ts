// The price comparisons (docs/integrations.md, «Порівняння цін»; owner's decisions 2026-12-29): kept by name, archived
// and never deleted. What a comparison shows is read by src/price-comparisons/table.ts.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type MatchedModel, readMatches } from "../catalog/matches.js";
import type { PriceLog, PriceOrders } from "../competitors/price-orders.js";
import { prismaCode } from "../own-products/store.js";
import { pagesToCollect, type SiteToCollect, sitesToCollect } from "./collection-plan.js";
import { ComparisonFull, ComparisonNotFound } from "./errors.js";
import type { ComparisonChange, NewComparison } from "./request.js";
import { type ComparisonTable, readAnchors, readTable, rowPlans } from "./table.js";

// The owner's decision: more would not be read on a screen, and stage 3 collects prices for every row
export const MAX_ITEMS = 25;
// Of the list and of the form that adds a product; past them the answer says it is not complete
const MAX_LISTED = 200;
const FOREIGN_KEY_VIOLATION = "P2003";
const RECORD_NOT_FOUND = "P2025";

export interface ComparisonSummary {
  id: number;
  name: string;
  quantities: number[];
  products: number;
  isArchived: boolean;
  // ISO
  createdAt: string;
  updatedAt: string;
}

export interface ComparisonList {
  // The last changed first
  comparisons: ComparisonSummary[];
  isComplete: boolean;
}

export type AddedItem =
  // modelId: the product kept, the supplier's model of a competitor's product; isNew: false, it was there already
  | { isAdded: true; modelId: number; isNew: boolean }
  // The competitor's product is several suppliers' models: the user picks one, and that one is added
  | { isAdded: false; suppliers: MatchedModel[] };

// toCollect: what «Зібрати всі ціни» would ask for now, by site (src/price-comparisons/collection.ts)
export type ComparisonAnswer = ComparisonTable & { toCollect: SiteToCollect[] };

export interface PriceComparisonsService {
  list(isArchivedShown: boolean): Promise<ComparisonList>;
  create(input: NewComparison): Promise<ComparisonSummary>;
  // null: no such comparison
  table(id: number): Promise<ComparisonAnswer | null>;
  // ComparisonNotFound
  change(id: number, change: ComparisonChange): Promise<void>;
  // ComparisonNotFound for the comparison or the product, ComparisonFull past MAX_ITEMS
  add(id: number, modelId: number): Promise<AddedItem>;
  // false: the product was not in it
  remove(id: number, modelId: number): Promise<boolean>;
}

const SUMMARY = {
  id: true, name: true, quantities: true, isArchived: true, createdAt: true, updatedAt: true, _count: { select: { items: true } },
} as const;

interface SummaryRow {
  id: number;
  name: string;
  quantities: number[];
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  _count: { items: number };
}

function summaryOf({ _count, createdAt, updatedAt, ...row }: SummaryRow): ComparisonSummary {
  return { ...row, products: _count.items, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}

async function list(db: PrismaClient, isArchivedShown: boolean): Promise<ComparisonList> {
  const rows = await db.priceComparison.findMany({
    where: isArchivedShown ? {} : { isArchived: false }, select: SUMMARY,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: MAX_LISTED + 1,
  });
  return { comparisons: rows.slice(0, MAX_LISTED).map(summaryOf), isComplete: rows.length <= MAX_LISTED };
}

// The products of one comparison are added one at a time, so two presses at once cannot go past MAX_ITEMS
function insertItem(db: PrismaClient, comparisonId: number, modelId: number): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM price_comparison WHERE id = ${comparisonId} FOR UPDATE`;
    if (!locked.length) throw new ComparisonNotFound("no such comparison");
    const items = await tx.priceComparisonItem.findMany({ where: { comparisonId }, select: { modelId: true } });
    // A competitor's product kept before the import paired it is the supplier's row by now: the same product twice otherwise
    const rows = rowPlans(await readAnchors(tx, items.map((item) => item.modelId)), []);
    if (rows.some((row) => row.modelId === modelId || row.supplierId === modelId)) return false;
    if (items.length >= MAX_ITEMS) throw new ComparisonFull(`a comparison holds at most ${MAX_ITEMS} products`);
    await tx.priceComparisonItem.create({ data: { comparisonId, modelId } });
    await tx.priceComparison.update({ where: { id: comparisonId }, data: { updatedAt: new Date() } });
    return true;
  });
}

// A competitor's product is kept as the supplier's model it is paired with, so the row has our purchase price and the
// other competitors; one with no pair is kept itself. Of a supplier's model readMatches gives no suppliers.
async function add(db: PrismaClient, id: number, modelId: number): Promise<AddedItem> {
  const { suppliers } = await readMatches(db, modelId);
  if (suppliers.length > 1) return { isAdded: false, suppliers };
  const kept = suppliers[0]?.modelId ?? modelId;
  try {
    return { isAdded: true, modelId: kept, isNew: await insertItem(db, id, kept) };
  } catch (error) {
    if (prismaCode(error) === FOREIGN_KEY_VIOLATION) throw new ComparisonNotFound("no such product");
    throw error;
  }
}

async function remove(db: PrismaClient, comparisonId: number, modelId: number): Promise<boolean> {
  const { count } = await db.priceComparisonItem.deleteMany({ where: { comparisonId, modelId } });
  if (count) await db.priceComparison.updateMany({ where: { id: comparisonId }, data: { updatedAt: new Date() } });
  return count > 0;
}

async function answer(db: PrismaClient, id: number, log: Pick<PriceLog, "error">, orders: Pick<PriceOrders, "canCollect">):
  Promise<ComparisonAnswer | null> {
  const table = await readTable(db, id, log);
  return table && { ...table, toCollect: await sitesToCollect(pagesToCollect(table.rows, Date.now()), (code) => orders.canCollect(code)) };
}

export function createPriceComparisonsService(db: PrismaClient, log: Pick<PriceLog, "error">, orders: Pick<PriceOrders, "canCollect">):
  PriceComparisonsService {
  return {
    list: (isArchivedShown) => list(db, isArchivedShown),
    async create(input) {
      return summaryOf(await db.priceComparison.create({ data: input, select: SUMMARY }));
    },
    table: (id) => answer(db, id, log, orders),
    async change(id, change) {
      try {
        await db.priceComparison.update({ where: { id }, data: change, select: { id: true } });
      } catch (error) {
        if (prismaCode(error) === RECORD_NOT_FOUND) throw new ComparisonNotFound("no such comparison");
        throw error;
      }
    },
    add: (id, modelId) => add(db, id, modelId),
    remove: (id, modelId) => remove(db, id, modelId),
  };
}
