// The price comparisons (docs/integrations.md, «Порівняння цін»; owner's decisions 2026-12-29): kept by name, archived
// and never deleted. What a comparison shows is read by src/price-comparisons/table.ts.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { type MatchedModel, readMatches } from "../catalog/matches.js";
import type { PriceLog, PriceOrders } from "../competitors/price-orders.js";
import { prismaCode } from "../own-products/store.js";
import { pagesToCollect, type SiteToCollect, sitesToCollect } from "./collection-plan.js";
import { AlreadyCompared, ComparisonFull, ComparisonInputError, ComparisonNotFound } from "./errors.js";
import type { ComparisonChange, NewComparison } from "./request.js";
import { type ComparisonTable, type KeptItem, readAnchors, readTable, rowPlans } from "./table.js";

// The owner's decision: more would not be read on a screen, and stage 3 collects prices for every row
export const MAX_ITEMS = 25;
// Put by hand beside one product: each is a page more to read and to collect
export const MAX_ADDED_OFFERS = 20;
// Of the list and of the form that adds a product; past them the answer says it is not complete
const MAX_LISTED = 200;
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
  // The competitor's product is several suppliers' models: the user picks one, and it is asked for again with it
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
  // isPaired: with the same product at the competitors and its supplier, else alone; supplierModelId: the one picked of
  // several. ComparisonNotFound for the comparison or the product, ComparisonFull past MAX_ITEMS
  add(id: number, modelId: number, isPaired: boolean, supplierModelId?: number): Promise<AddedItem>;
  // The product already there, from now on with its pairs or alone. ComparisonNotFound, AlreadyCompared when with its pairs
  // it would be a second row of one supplier's model
  setPaired(id: number, modelId: number, isPaired: boolean): Promise<void>;
  // Shows a competitor's product beside one of the comparison or takes it off, there alone. ComparisonNotFound,
  // ComparisonInputError for a product that is no competitor's, ComparisonFull past MAX_ADDED_OFFERS
  setOffer(id: number, itemModelId: number, modelId: number, isShown: boolean): Promise<void>;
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

interface Locked {
  tx: Prisma.TransactionClient;
  // The codes of the competitors chosen, empty for every one
  competitors: string[];
}

// The products of one comparison change one at a time, so two presses at once cannot go past its bounds
function withComparisonLocked<T>(db: PrismaClient, comparisonId: number, work: (locked: Locked) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ competitors: string[] }[]>`SELECT competitors FROM price_comparison WHERE id = ${comparisonId} FOR UPDATE`;
    if (!row) throw new ComparisonNotFound("no such comparison");
    return work({ tx, competitors: row.competitors });
  });
}

// Marks the comparison changed. A competitor's product that was added has its competitor chosen too: hidden, it would look
// as if nothing was added
async function touch({ tx, competitors }: Locked, comparisonId: number, added: SourceOf | null = null): Promise<void> {
  const isHidden = added?.kind === "competitor" && competitors.length > 0 && !competitors.includes(added.code);
  await tx.priceComparison.update({
    where: { id: comparisonId }, data: { updatedAt: new Date(), ...(isHidden ? { competitors: [...competitors, added.code] } : {}) },
  });
}

const SOURCE = { source: { select: { kind: true, code: true } } } as const;

interface SourceOf {
  kind: string;
  code: string;
}

interface NewItem {
  // The product kept, and the one the user added: a competitor's is kept as its supplier's model
  modelId: number;
  addedId: number;
  isPaired: boolean;
}

// Asked for with its pairs, a product that has its row already is brought into sight there: the row may stand alone, the
// product may have been taken off it, or its competitor left out
async function showInRow(locked: Locked, comparisonId: number, itemModelId: number, { addedId, source }: { addedId: number; source: SourceOf }): Promise<void> {
  const { tx } = locked;
  await tx.priceComparisonItem.updateMany({ where: { comparisonId, modelId: itemModelId }, data: { isPaired: true } });
  await tx.priceComparisonOffer.deleteMany({ where: { comparisonId, itemModelId, modelId: addedId, isShown: false } });
  await touch(locked, comparisonId, source);
}

// false: it has a row already
function insertItem(db: PrismaClient, comparisonId: number, { modelId, addedId, isPaired }: NewItem): Promise<boolean> {
  return withComparisonLocked(db, comparisonId, async (locked) => {
    const { tx } = locked;
    const items = await tx.priceComparisonItem.findMany({ where: { comparisonId }, select: { modelId: true, isPaired: true } });
    const added = await tx.productModel.findUnique({ where: { id: addedId }, select: SOURCE });
    if (!added) throw new ComparisonNotFound("no such product");
    // A competitor's product kept before the import paired it is the supplier's row by now: the same product twice otherwise.
    // One put alone is a row of its own whatever the others show
    const rows = rowPlans(await readAnchors(tx, items.map((item) => item.modelId)), [], items, []);
    // The one with its pairs before the model standing alone, which would become a second such row
    const row = rows.find((each) => isPaired && each.isPaired && each.supplierId === modelId)
      ?? rows.find((each) => each.modelId === modelId);
    if (row) {
      if (isPaired) await showInRow(locked, comparisonId, row.modelId, { addedId, source: added.source });
      return false;
    }
    if (items.length >= MAX_ITEMS) throw new ComparisonFull(`a comparison holds at most ${MAX_ITEMS} products`);
    await tx.priceComparisonItem.create({ data: { comparisonId, modelId, isPaired } });
    await touch(locked, comparisonId, added.source);
    return true;
  });
}

// With its pairs a competitor's product is kept as the supplier's model it is paired with, so the row has our purchase
// price and the other competitors; one with no pair, or added alone, is kept itself. Of a supplier's model readMatches
// gives no suppliers.
async function add(db: PrismaClient, id: number, modelId: number, isPaired: boolean, supplierModelId: number | null): Promise<AddedItem> {
  const suppliers = isPaired ? (await readMatches(db, modelId)).suppliers : [];
  // One picked that is no pair by now is asked for again: another's purchase price is not what was picked
  const supplier = supplierModelId === null && suppliers.length === 1 ? suppliers[0] : suppliers.find((each) => each.modelId === supplierModelId);
  if (suppliers.length && !supplier) return { isAdded: false, suppliers };
  const kept = supplier?.modelId ?? modelId;
  return { isAdded: true, modelId: kept, isNew: await insertItem(db, id, { modelId: kept, addedId: modelId, isPaired }) };
}

function setPaired(db: PrismaClient, comparisonId: number, modelId: number, isPaired: boolean): Promise<void> {
  return withComparisonLocked(db, comparisonId, async (locked) => {
    const { tx } = locked;
    const items = await tx.priceComparisonItem.findMany({ where: { comparisonId }, select: { modelId: true, isPaired: true } });
    if (!items.some((item) => item.modelId === modelId)) throw new ComparisonNotFound("no such product in the comparison");
    if (isPaired) {
      const changed = items.map((item) => (item.modelId === modelId ? { modelId, isPaired } : item));
      const rows = rowPlans(await readAnchors(tx, items.map((item) => item.modelId)), [], changed, []);
      const supplierId = rows.find((row) => row.modelId === modelId)?.supplierId ?? null;
      if (supplierId !== null && rows.some((row) => row.modelId !== modelId && row.supplierId === supplierId)) {
        throw new AlreadyCompared("the supplier's model of this product has a row already");
      }
    }
    await tx.priceComparisonItem.updateMany({ where: { comparisonId, modelId }, data: { isPaired } });
    await touch(locked, comparisonId);
  });
}

// Whether the row has the competitor's product without anybody putting it there: it is the row's own, or a pair gives it
async function isGiven(tx: Prisma.TransactionClient, item: KeptItem, modelId: number): Promise<boolean> {
  const [plan] = rowPlans(await readAnchors(tx, [item.modelId]), [], [item], []);
  if (!plan || plan.supplierId === null) return modelId === item.modelId;
  return plan.isPaired && await tx.competitorMatch.count({ where: { competitorModelId: modelId, modelId: plan.supplierId } }) > 0;
}

// Those off sale are out of sight and cannot be taken off, so they take no place
async function checkRoomBeside(tx: Prisma.TransactionClient, { modelId, ...row }: { comparisonId: number; itemModelId: number; modelId: number }):
  Promise<void> {
  const shown = await tx.priceComparisonOffer.count({ where: { ...row, isShown: true, modelId: { not: modelId }, model: { isActive: true } } });
  if (shown >= MAX_ADDED_OFFERS) throw new ComparisonFull(`at most ${MAX_ADDED_OFFERS} products are added beside one`);
}

function setOffer(db: PrismaClient, comparisonId: number, itemModelId: number, modelId: number, isShown: boolean): Promise<void> {
  return withComparisonLocked(db, comparisonId, async (locked) => {
    const { tx } = locked;
    const key = { comparisonId, itemModelId, modelId };
    const [item, model] = [
      await tx.priceComparisonItem.findUnique({ where: { comparisonId_modelId: { comparisonId, modelId: itemModelId } }, select: { modelId: true, isPaired: true } }),
      await tx.productModel.findUnique({ where: { id: modelId }, select: { isActive: true, ...SOURCE } }),
    ];
    if (!item) throw new ComparisonNotFound("no such product in the comparison");
    if (!model || (isShown && !model.isActive)) throw new ComparisonNotFound("no such product on sale");
    if (model.source.kind !== "competitor") throw new ComparisonInputError("only a competitor's product stands beside another; a supplier's is a row");
    if (isShown && await isGiven(tx, item, modelId)) {
      // Put back, not added: it goes with its pair, and takes no place among those added
      await tx.priceComparisonOffer.deleteMany({ where: key });
    } else {
      if (isShown) await checkRoomBeside(tx, key);
      await tx.priceComparisonOffer.upsert({
        where: { comparisonId_itemModelId_modelId: key }, create: { ...key, isShown }, update: { isShown, decidedAt: new Date() },
      });
    }
    await touch(locked, comparisonId, isShown ? model.source : null);
  });
}

// Under the lock, as a product put beside this one at the same time would find it gone in the middle
async function remove(db: PrismaClient, comparisonId: number, modelId: number): Promise<boolean> {
  try {
    return await withComparisonLocked(db, comparisonId, async (locked) => {
      const { count } = await locked.tx.priceComparisonItem.deleteMany({ where: { comparisonId, modelId } });
      if (count) await touch(locked, comparisonId);
      return count > 0;
    });
  } catch (error) {
    if (error instanceof ComparisonNotFound) return false;
    throw error;
  }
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
    add: (id, modelId, isPaired, supplierModelId) => add(db, id, modelId, isPaired, supplierModelId ?? null),
    setPaired: (id, modelId, isPaired) => setPaired(db, id, modelId, isPaired),
    setOffer: (id, itemModelId, modelId, isShown) => setOffer(db, id, itemModelId, modelId, isShown),
    remove: (id, modelId) => remove(db, id, modelId),
  };
}
