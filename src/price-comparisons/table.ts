// What a price comparison shows (docs/integrations.md, «Порівняння цін»): of each of its products our purchase price
// and every page of the competitors that sell it, for each of the comparison's quantities. Out of the daily prices, read
// each time; the pairs too, so a pair found by last night's import is in the answer.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type CatalogItem, readCatalogItems } from "../catalog/store.js";
import { shownText } from "../catalog/shown-texts.js";
import { onlineDiscountOf } from "../competitors/online-discount.js";
import { isCompetitorCode, type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import { readFreshRuns, readVariants, type VariantRow } from "../search/store.js";
import type { SourceKind } from "../suppliers/types.js";
import {
  isDeliveryIncluded, isGoodsPrice, type QuantityPrice, quantityPrice, type Scale, stepRuleOf, withDifference,
} from "./quantity-price.js";

export interface ComparisonOffer {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  name: string | null;
  // The competitor's own page
  pageUrl: string | null;
  priceTerms: PriceTerms | null;
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  // When the collection service last saw the page, ISO; null: not known
  collectedAt: string | null;
  // One for each of the comparison's quantities, in their order
  prices: QuantityPrice[];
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
  // The supplier's model the row compares, or the competitor's product itself while no single model is its pair
  item: CatalogItem;
  // null: the row is of a competitor's product
  purchase: Purchase | null;
  // By competitor, then by code: several pages of one competitor all stand here (owner's decision 2026-12-29)
  offers: ComparisonOffer[];
}

export interface ComparisonTable {
  id: number;
  name: string;
  // Ascending
  quantities: number[];
  // The codes of the competitors chosen; empty: every one
  competitors: string[];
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

// A row before its prices: the product kept, the supplier's model it stands for and the competitors' products
export interface RowPlan {
  modelId: number;
  supplierId: number | null;
  offerIds: number[];
}

// A competitor's product kept in the comparison becomes its supplier's row as soon as it has a single pair
export function rowPlans(anchors: AnchorRow[], pairs: PairRow[]): RowPlan[] {
  return anchors.map(({ modelId, sourceKind, supplierIds }) => {
    const supplierId = sourceKind === "supplier" ? modelId : supplierIds.length === 1 ? supplierIds[0] ?? null : null;
    if (supplierId === null) return { modelId, supplierId, offerIds: [modelId] };
    return {
      modelId, supplierId,
      offerIds: pairs.filter((pair) => pair.supplierModelId === supplierId).map((pair) => pair.competitorModelId),
    };
  });
}

// The scale of each variant with a price: the primary price and its further steps
export function scalesOf(variants: VariantRow[]): Scale[] {
  return variants.flatMap(({ price, currency, priceMinQuantity, priceSteps }) => (price !== null && currency !== null
    && priceMinQuantity !== null ? [{ currency, steps: [{ minQuantity: priceMinQuantity, amount: price }, ...priceSteps] }] : []));
}

export interface TableParts {
  quantities: number[];
  items: ReadonlyMap<number, CatalogItem>;
  offers: ReadonlyMap<number, OfferRow>;
  variants: ReadonlyMap<number, VariantRow[]>;
  // By the supplier's code
  importedAt: ReadonlyMap<string, string>;
}

function offerOf(row: OfferRow, parts: TableParts, purchase: Purchase | null): ComparisonOffer {
  const { sourceCode, sourceName, savedDiscount, isAnyQuantity, quantityStep, deliveryPrice, priceTerms, ...facts } = row;
  const competitor = isCompetitorCode(sourceCode) ? sourceCode : null;
  const terms = priceTermsOf(sourceCode, priceTerms);
  const rule = stepRuleOf(competitor, { isAnyQuantity, quantityStep });
  const scales = scalesOf(parts.variants.get(row.modelId) ?? []);
  const percent = onlineDiscountOf(sourceCode, savedDiscount);
  const isWithDelivery = isDeliveryIncluded(competitor, terms, deliveryPrice);
  const isGoods = isGoodsPrice(terms, isWithDelivery);
  return {
    ...facts, source: { code: sourceCode, name: sourceName }, priceTerms: terms,
    isDeliveryIncluded: isWithDelivery,
    prices: parts.quantities.map((quantity, index) => {
      const price = quantityPrice(scales, quantity, rule, percent);
      return isGoods ? withDifference(price, purchase?.prices[index]) : price;
    }),
  };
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
    return row ? [offerOf(row, parts, purchase)] : [];
  });
  return { modelId: plan.modelId, item, purchase, offers };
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

function readOffers(db: PrismaClient, modelIds: number[]): Promise<OfferRow[]> {
  return db.$queryRaw<OfferRow[]>`
    SELECT c.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", c.code, ${shownText("c.name")} AS name,
      c.attributes->>'pageUrl' AS "pageUrl", c.attributes->>'priceTerms' AS "priceTerms",
      c.attributes->>'seenAt' AS "collectedAt", c.attributes->>'isAnyQuantity' AS "isAnyQuantity",
      c.attributes->>'quantityStep' AS "quantityStep", c.attributes->>'delivery' AS "deliveryPrice",
      ss.discount_percent::integer AS "savedDiscount"
    FROM product_model c JOIN source s ON s.id = c.source_id LEFT JOIN source_settings ss ON ss.source_id = s.id
    WHERE c.id = ANY(${modelIds}::integer[])`;
}

async function readImportTimes(db: PrismaClient): Promise<Map<string, string>> {
  const rows = await db.$queryRaw<{ code: string; finishedAt: Date }[]>`
    SELECT s.code, max(r.finished_at) AS "finishedAt" FROM sync_run r JOIN source s ON s.id = r.source_id
    WHERE r.kind = 'catalog' AND r.status = 'succeeded' AND r.finished_at IS NOT NULL GROUP BY s.code`;
  return new Map(rows.map((row) => [row.code, row.finishedAt.toISOString()]));
}

async function readRows(db: PrismaClient, modelIds: number[], quantities: number[]): Promise<ComparisonRow[]> {
  if (!modelIds.length) return [];
  const anchors = await readAnchors(db, modelIds);
  const supplierIds = anchors.flatMap((anchor) => (anchor.sourceKind === "supplier" ? [anchor.modelId] : anchor.supplierIds));
  const plans = rowPlans(anchors, await readPairs(db, supplierIds));
  const itemIds = [...new Set(plans.map((plan) => plan.supplierId ?? plan.modelId))];
  const offerIds = [...new Set(plans.flatMap((plan) => plan.offerIds))];
  const [items, offers, variants, importedAt] = await Promise.all([
    readCatalogItems(db, itemIds),
    readOffers(db, offerIds),
    readFreshRuns(db).then((freshRuns) => readVariants(db, [...new Set([...itemIds, ...offerIds])], freshRuns)),
    readImportTimes(db),
  ]);
  const parts: TableParts = {
    quantities, items, importedAt, offers: new Map(offers.map((offer) => [offer.modelId, offer])),
    variants: Map.groupBy(variants, (variant) => variant.modelId),
  };
  return plans.map((plan) => comparisonRow(plan, parts));
}

export async function readTable(db: PrismaClient, id: number): Promise<ComparisonTable | null> {
  const comparison = await db.priceComparison.findUnique({
    where: { id }, include: { items: { select: { modelId: true }, orderBy: [{ createdAt: "asc" }, { modelId: "asc" }] } },
  });
  if (!comparison) return null;
  const { items, createdAt, updatedAt, ...head } = comparison;
  const [sources, rows] = await Promise.all([
    db.source.findMany({ where: { kind: "competitor" }, select: { code: true, name: true }, orderBy: { code: "asc" } }),
    readRows(db, items.map((item) => item.modelId), comparison.quantities),
  ]);
  return { ...head, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(), sources, rows };
}
