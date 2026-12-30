// What a price comparison shows (docs/integrations.md, «Порівняння цін»): of each of its products our purchase price
// and every page of the competitors that sell it, for each of the comparison's quantities and with its printing. Out of
// the daily prices and the grids collected before, read each time; the pairs too, so a pair found by last night's import
// or put by hand a moment ago is in the answer. Beside them what people put or took off in this comparison alone (owner's
// decision 2026-12-30).
import type { PrismaClient } from "../generated/prisma/client.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";
import { type CatalogItem, readCatalogItems } from "../catalog/store.js";
import type { MatchedModel } from "../catalog/matches.js";
import { shownText } from "../catalog/shown-texts.js";
import { onlineDiscountOf } from "../competitors/online-discount.js";
import { readGrid, snapshotsOf } from "../competitors/price-snapshots.js";
import type { PriceLog } from "../competitors/price-orders.js";
import { PRICE_SITES } from "../competitors/price-sites.js";
import { isCompetitorCode, type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import { readFreshRuns, readVariants, type VariantRow } from "../search/store.js";
import type { SourceKind } from "../suppliers/types.js";
import { type CollectedPrice, isInEarlier, type NoPrintPrice, type PrintAnswer, printPrices, withEarlier } from "./print-price.js";
import {
  isDeliveryIncluded, isGoodsPrice, isUnprintedPrice, type QuantityPrice, quantityPrice, type Scale, stepRuleOf, withDifference,
} from "./quantity-price.js";

// A daily price; one of the collected grid; or why there is none with the printing asked for. daily: shown under the
// reason with its own terms, without printing the price that holds one or may (owner's decision 2026-12-29), and with a
// printing the price of a site whose grid names none (2026-12-30)
export type OfferPrice = QuantityPrice | CollectedPrice | (NoPrintPrice & { daily?: QuantityPrice });

export interface ComparisonOffer {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  name: string | null;
  // The competitor's own page
  pageUrl: string | null;
  // These three are of the daily price: a collected one says the same of its own
  priceTerms: PriceTerms | null;
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  // When the collection service last saw the page, ISO; null: not known
  collectedAt: string | null;
  // One for each of the comparison's quantities, in their order
  prices: OfferPrice[];
  // Put beside the product in this comparison, no pair gives it: it may be another product
  isAddedHere: boolean;
}

export interface Purchase {
  // When the supplier's last complete import ended, ISO; null: never
  importedAt: string | null;
  // As an offer's
  prices: QuantityPrice[];
}

export interface ComparisonRow {
  // The product kept in the comparison: what the row is removed by
  modelId: number;
  // The supplier's model the row compares, or the competitor's product itself: put alone, or with no single pair
  item: CatalogItem;
  // null: the row is of a competitor's product
  purchase: Purchase | null;
  // false: the product alone, its pairs not looked at
  isPaired: boolean;
  // Of the competitors chosen, by competitor, then by code, then those added here as they were added: several pages of one
  // all stand here (owner's decision 2026-12-29)
  offers: ComparisonOffer[];
  // Of the same competitors, those a pair gives and people took off this row
  removed: MatchedModel[];
}

export interface ComparisonTable {
  id: number;
  name: string;
  // Ascending
  quantities: number[];
  // The codes of the competitors chosen; empty: every one
  competitors: string[];
  printing: ComparisonPrinting;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  // Every competitor of the catalogue, by code: what the choice above is made of
  sources: { code: string; name: string }[];
  rows: ComparisonRow[];
}

export interface PairRow {
  // The competitor's product and the supplier's model
  competitorModelId: number;
  supplierModelId: number;
}

export interface OfferRow {
  modelId: number;
  sourceCode: string;
  sourceName: string;
  code: string;
  name: string | null;
  pageUrl: string | null;
  priceTerms: string | null;
  collectedAt: string | null;
  isAnyQuantity: string | null;
  quantityStep: string | null;
  deliveryPrice: string | null;
  savedDiscount: number | null;
}

export interface AnchorRow {
  modelId: number;
  sourceKind: SourceKind;
  // The active suppliers' models a competitor's product is paired with
  supplierIds: number[];
}

// A product of the comparison
export interface KeptItem {
  modelId: number;
  isPaired: boolean;
}

// What people said of a competitor's product in one row
export interface OfferChoice {
  itemModelId: number;
  modelId: number;
  isShown: boolean;
}

// A row before its prices: the product kept, the supplier's model it stands for and the competitors' products
export interface RowPlan {
  modelId: number;
  supplierId: number | null;
  isPaired: boolean;
  offerIds: number[];
  // Of offerIds, those no pair gives
  addedIds: number[];
  // Those a pair gives and people took off
  removedIds: number[];
}

// A competitor's product kept in the comparison becomes its supplier's row as soon as it has a single pair, unless it was
// put there alone. The row's own product is always in it: to be rid of it, the row goes
export function rowPlans(anchors: AnchorRow[], pairs: PairRow[], items: KeptItem[], choices: OfferChoice[]): RowPlan[] {
  const alone = new Set(items.filter((item) => !item.isPaired).map((item) => item.modelId));
  return anchors.map(({ modelId, sourceKind, supplierIds }) => {
    const isPaired = !alone.has(modelId);
    const single = isPaired && supplierIds.length === 1 ? supplierIds[0] ?? null : null;
    const supplierId = sourceKind === "supplier" ? modelId : single;
    const paired = isPaired ? pairs.filter((pair) => pair.supplierModelId === supplierId).map((pair) => pair.competitorModelId) : [];
    const said = choices.filter((choice) => choice.itemModelId === modelId);
    const refused = new Set(said.filter((choice) => !choice.isShown).map((choice) => choice.modelId));
    const known = supplierId === null ? [modelId] : paired.filter((id) => !refused.has(id));
    const addedIds = said.filter((choice) => choice.isShown && !known.includes(choice.modelId)).map((choice) => choice.modelId);
    return { modelId, supplierId, isPaired, offerIds: [...known, ...addedIds], addedIds, removedIds: paired.filter((id) => refused.has(id)) };
  });
}

// The scale of each variant with a price: the primary price and its further steps
export function scalesOf(variants: VariantRow[]): Scale[] {
  return variants.flatMap(({ price, currency, priceMinQuantity, priceSteps }) => (price !== null && currency !== null
    && priceMinQuantity !== null ? [{ currency, steps: [{ minQuantity: priceMinQuantity, amount: price }, ...priceSteps] }] : []));
}

export interface TableParts {
  quantities: number[];
  printing: ComparisonPrinting;
  items: ReadonlyMap<number, CatalogItem>;
  offers: ReadonlyMap<number, OfferRow>;
  variants: ReadonlyMap<number, VariantRow[]>;
  // By the supplier's code
  importedAt: ReadonlyMap<string, string>;
  // Out of the collected grids of each product that has one and whose answer they are (isGridAsked)
  collected: ReadonlyMap<number, PrintAnswer[]>;
}

// The daily price is the answer of a comparison without printing where it holds none
function isDailyAsked(row: Pick<OfferRow, "sourceCode" | "priceTerms">, printing: ComparisonPrinting): boolean {
  return printing === "none" && isUnprintedPrice(priceTermsOf(row.sourceCode, row.priceTerms));
}

// No grid names competitor-b's printing, only whether there is one
function isGridAsked(row: OfferRow, printing: ComparisonPrinting): boolean {
  if (!isCompetitorCode(row.sourceCode) || isDailyAsked(row, printing)) return false;
  return printing === "none" || PRICE_SITES[row.sourceCode].isPrintNamed;
}

function printAnswers(row: OfferRow, { quantities, printing, collected }: TableParts): PrintAnswer[] {
  const reason: NoPrintPrice = isGridAsked(row, printing) ? { kind: "not-collected" } : { kind: "print-unnamed", prints: [] };
  return collected.get(row.modelId) ?? quantities.map(() => reason);
}

function offerOf(row: OfferRow, parts: TableParts, purchase: Purchase | null, isAddedHere: boolean): ComparisonOffer {
  const { sourceCode, sourceName, savedDiscount, isAnyQuantity, quantityStep, deliveryPrice, priceTerms, ...facts } = row;
  const competitor = isCompetitorCode(sourceCode) ? sourceCode : null;
  const terms = priceTermsOf(sourceCode, priceTerms);
  const rule = stepRuleOf(competitor, { isAnyQuantity, quantityStep });
  const scales = scalesOf(parts.variants.get(row.modelId) ?? []);
  const percent = onlineDiscountOf(sourceCode, savedDiscount);
  const isWithDelivery = isDeliveryIncluded(competitor, terms, deliveryPrice);
  const isGoods = isGoodsPrice(terms, isWithDelivery);
  const dailyOf = (quantity: number) => quantityPrice(scales, quantity, rule, percent);
  const prices = isDailyAsked(row, parts.printing)
    ? parts.quantities.map((quantity, index) => (isGoods ? withDifference(dailyOf(quantity), purchase?.prices[index]) : dailyOf(quantity)))
    : printAnswers(row, parts).map((price, index): OfferPrice => {
      const quantity = parts.quantities[index];
      const hasDaily = parts.printing === "none" || !isGridAsked(row, parts.printing);
      if (price.kind === "collected" || !hasDaily || quantity === undefined) return price;
      const daily = dailyOf(quantity);
      return daily.kind === "no-price" ? price : { ...price, daily };
    });
  return { ...facts, source: { code: sourceCode, name: sourceName }, priceTerms: terms, isDeliveryIncluded: isWithDelivery, prices, isAddedHere };
}

function purchaseOf(item: CatalogItem, parts: TableParts): Purchase {
  const scales = scalesOf(parts.variants.get(item.modelId) ?? []);
  const rule = stepRuleOf(null, { isAnyQuantity: null, quantityStep: null });
  return {
    importedAt: parts.importedAt.get(item.source.code) ?? null,
    prices: parts.quantities.map((quantity) => quantityPrice(scales, quantity, rule, null)),
  };
}

export function comparisonRow(plan: RowPlan, parts: TableParts): ComparisonRow {
  const item = parts.items.get(plan.supplierId ?? plan.modelId);
  // Its foreign key holds the product in the database, and both reads are of the same ids
  if (!item) throw new Error(`comparison: no product ${plan.supplierId ?? plan.modelId} was read`);
  const purchase = plan.supplierId === null ? null : purchaseOf(item, parts);
  const offers = plan.offerIds.flatMap((id) => {
    const row = parts.offers.get(id);
    return row ? [offerOf(row, parts, purchase, plan.addedIds.includes(id))] : [];
  });
  const removed = plan.removedIds.flatMap((id) => {
    const row = parts.offers.get(id);
    return row ? [{ modelId: id, source: { code: row.sourceCode, name: row.sourceName }, code: row.code, name: row.name }] : [];
  });
  return { modelId: plan.modelId, item, purchase, isPaired: plan.isPaired, offers, removed };
}

export function readAnchors(db: Pick<PrismaClient, "$queryRaw">, modelIds: number[]): Promise<AnchorRow[]> {
  return db.$queryRaw<AnchorRow[]>`
    SELECT m.id AS "modelId", s.kind::text AS "sourceKind",
      array(SELECT cm.model_id FROM competitor_match cm JOIN product_model p ON p.id = cm.model_id AND p.is_active
        WHERE cm.competitor_model_id = m.id ORDER BY cm.model_id) AS "supplierIds"
    FROM product_model m JOIN source s ON s.id = m.source_id
    WHERE m.id = ANY(${modelIds}::integer[])
    ORDER BY array_position(${modelIds}::integer[], m.id)`;
}

function readPairs(db: PrismaClient, supplierIds: number[]): Promise<PairRow[]> {
  return db.$queryRaw<PairRow[]>`
    SELECT cm.competitor_model_id AS "competitorModelId", cm.model_id AS "supplierModelId"
    FROM competitor_match cm
    JOIN product_model c ON c.id = cm.competitor_model_id AND c.is_active
    JOIN source s ON s.id = c.source_id
    WHERE cm.model_id = ANY(${supplierIds}::integer[])
    ORDER BY s.code, c.code, c.id`;
}

// competitors: the codes chosen, empty for every one: a grid of one the screen does not show is not read for nothing
function readOffers(db: PrismaClient, modelIds: number[], competitors: string[]): Promise<OfferRow[]> {
  return db.$queryRaw<OfferRow[]>`
    SELECT c.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", c.code, ${shownText("c.name")} AS name,
      c.attributes->>'pageUrl' AS "pageUrl", c.attributes->>'priceTerms' AS "priceTerms",
      c.attributes->>'seenAt' AS "collectedAt", c.attributes->>'isAnyQuantity' AS "isAnyQuantity",
      c.attributes->>'quantityStep' AS "quantityStep", c.attributes->>'delivery' AS "deliveryPrice",
      ss.discount_percent::integer AS "savedDiscount"
    FROM product_model c JOIN source s ON s.id = c.source_id LEFT JOIN source_settings ss ON ss.source_id = s.id
    WHERE c.id = ANY(${modelIds}::integer[]) AND (cardinality(${competitors}::text[]) = 0 OR s.code = ANY(${competitors}::text[]))`;
}

async function readImportTimes(db: PrismaClient): Promise<Map<string, string>> {
  const rows = await db.$queryRaw<{ code: string; finishedAt: Date }[]>`
    SELECT s.code, max(r.finished_at) AS "finishedAt" FROM sync_run r JOIN source s ON s.id = r.source_id
    WHERE r.kind = 'catalog' AND r.status = 'succeeded' AND r.finished_at IS NOT NULL GROUP BY s.code`;
  return new Map(rows.map((row) => [row.code, row.finishedAt.toISOString()]));
}

// The service's own word for a price it could not read
const UNREADABLE: NoPrintPrice = { kind: "site-reason", reason: "failed" };

type Asked = Pick<TableParts, "quantities" | "printing"> & Pick<ComparisonTable, "competitors">;

// One grid at a time, as some are of megabytes and a comparison may have over a hundred: the prices are taken out of each
// and it is let go. An earlier one is read only for what the newer was not asked for
async function readCollected(db: PrismaClient, offers: OfferRow[], { quantities, printing }: Asked, log: Pick<PriceLog, "error">):
  Promise<Map<number, PrintAnswer[]>> {
  const sources = new Map(offers.flatMap((offer) => {
    const { modelId, sourceCode: competitor, savedDiscount } = offer;
    if (!isCompetitorCode(competitor) || !isGridAsked(offer, printing)) return [];
    return [[modelId, { competitor, onlinePercent: onlineDiscountOf(competitor, savedDiscount) }] as const];
  }));
  const collected = new Map<number, PrintAnswer[]>();
  for (const [modelId, snapshotIds] of await snapshotsOf(db, [...sources.keys()], quantities)) {
    const source = sources.get(modelId);
    if (!source) continue;
    for (const id of snapshotIds) {
      const newer = collected.get(modelId);
      if (newer && !isInEarlier(newer)) break;
      const kept = await readGrid(db, id, log);
      // It says nothing of what the newer one lacks, and an earlier one may still have it
      if (!kept.grid && newer) continue;
      const answers = kept.grid ? printPrices(kept, { ...source, printing, quantities }) : quantities.map(() => UNREADABLE);
      collected.set(modelId, newer ? withEarlier(newer, answers) : answers);
    }
  }
  return collected;
}

// As the paired products, of those on sale only: the choice stays, and shows its product again once it is back
function readChoices(db: PrismaClient, comparisonId: number): Promise<OfferChoice[]> {
  return db.priceComparisonOffer.findMany({
    where: { comparisonId, model: { isActive: true } }, select: { itemModelId: true, modelId: true, isShown: true },
    orderBy: [{ decidedAt: "asc" }, { modelId: "asc" }],
  });
}

async function readRows(db: PrismaClient, id: number, kept: KeptItem[], asked: Asked, log: Pick<PriceLog, "error">): Promise<ComparisonRow[]> {
  if (!kept.length) return [];
  const [anchors, choices] = await Promise.all([readAnchors(db, kept.map((item) => item.modelId)), readChoices(db, id)]);
  const supplierIds = anchors.flatMap((anchor) => (anchor.sourceKind === "supplier" ? [anchor.modelId] : anchor.supplierIds));
  const plans = rowPlans(anchors, await readPairs(db, supplierIds), kept, choices);
  const itemIds = [...new Set(plans.map((plan) => plan.supplierId ?? plan.modelId))];
  const offerIds = [...new Set(plans.flatMap((plan) => plan.offerIds))];
  const [items, offers, variants, importedAt] = await Promise.all([
    readCatalogItems(db, itemIds),
    readOffers(db, [...new Set([...offerIds, ...plans.flatMap((plan) => plan.removedIds)])], asked.competitors),
    readFreshRuns(db).then((freshRuns) => readVariants(db, [...new Set([...itemIds, ...offerIds])], freshRuns)),
    readImportTimes(db),
  ]);
  // The grids are read for what is shown: a product taken off one row may stand in another
  const shown = new Set(offerIds);
  const parts: TableParts = {
    quantities: asked.quantities, printing: asked.printing, items, importedAt,
    collected: await readCollected(db, offers.filter((offer) => shown.has(offer.modelId)), asked, log),
    offers: new Map(offers.map((offer) => [offer.modelId, offer])),
    variants: Map.groupBy(variants, (variant) => variant.modelId),
  };
  return plans.map((plan) => comparisonRow(plan, parts));
}

export async function readTable(db: PrismaClient, id: number, log: Pick<PriceLog, "error">): Promise<ComparisonTable | null> {
  const comparison = await db.priceComparison.findUnique({
    where: { id }, include: { items: { select: { modelId: true, isPaired: true }, orderBy: [{ createdAt: "asc" }, { modelId: "asc" }] } },
  });
  if (!comparison) return null;
  const { items, createdAt, updatedAt, ...head } = comparison;
  const sources = await db.source.findMany({ where: { kind: "competitor" }, select: { code: true, name: true }, orderBy: { code: "asc" } });
  // As the screen reads the choice (chosenCompetitors in web-erp/src/core/comparison-query.ts): of those still there
  const competitors = sources.map((source) => source.code).filter((code) => comparison.competitors.includes(code));
  const rows = await readRows(db, id, items, { ...comparison, competitors }, log);
  return { ...head, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(), sources, rows };
}
