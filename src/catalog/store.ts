// The suppliers' catalogue (docs/integrations.md, «Каталог»; decision 2026-11-29): a page of models by the search's own
// filters and a few of its own, and one model's card. A variant filter (stock, offer) holds on one variant: a model
// passes when one of its active variants has the stock and the offer asked for. The price is the model's own, the lowest
// one its card shows. Prices are purchase prices in the supplier's currency (confidential: never in logs, git or dumps).
import { decideMatch } from "../competitors/match-decisions.js";
import { onlineDiscountOf, withOnlinePrice } from "../competitors/online-discount.js";
import { isCompetitorCode } from "../competitors/supplier-codes.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { thumbUrl } from "../photos/thumbs.js";
import {
  categoryOf, pagedVariant, resultPhoto, type ResultPhoto, type ResultVariant, shownPhotos, type ShownPrice, variantOf,
} from "../search/results.js";
import { scopeFilters, type SourceScope } from "../search/scope.js";
import { resolveFilters } from "../search/search.js";
import {
  FAILED_PHOTO_LAST, type FreshRuns, freshStock, offerFilter, type PhotoRow, placeFilters, readFreshRuns, readInTransaction,
  readVariants, stockFilter, type StoreFilters, timeoutSettings,
} from "../search/store.js";
import { supplierPageUrl } from "../suppliers/page-url.js";
import type { OfferKind, SourceKind } from "../suppliers/types.js";
import { type DailyPrice, dailyPriceOf } from "./daily-price.js";
import { type ModelMatches, readMatches } from "./matches.js";
import { CATALOG_PAGE_SIZE, type CatalogOrder, type CatalogQuery, containsPattern } from "./request.js";
import { shownLanguage, shownPath, shownPathLanguage, shownText, type TextLanguage } from "./shown-texts.js";

// As a search's query: locally the slowest page (by price) takes 270 ms on 18 thousand models (2026-11-29)
const STATEMENT_TIMEOUT = "4s";
// German where the source gives it, English otherwise (src/catalog/shown-texts.ts)
const NAME = shownText("m.name");
const CATEGORY = shownPath("m.category");
const TEXT_LANGUAGE = shownLanguage("m.name");
const CATEGORY_LANGUAGE = shownPathLanguage("m.category");
// Of photo p of a model of source s: a competitor's photo only as our reduced copy, so the screen never loads it from
// the competitor's site (decision 2026-11-30); the copies come with its vectors in stage 8b. The own products' covers
// keep to it too (src/own-products/assortment.ts)
export const SHOWN_PHOTO = Prisma.sql`(s.kind = 'supplier' OR p.thumb_sha256 IS NOT NULL)`;

export interface CatalogSource {
  code: string;
  name: string;
  kind: SourceKind;
}

export interface CatalogItem {
  modelId: number;
  source: CatalogSource;
  code: string;
  // The texts in German where the source gives it; textLanguage is the name's and categoryLanguage the path's, for
  // the screen's lang attribute
  name: string | null;
  category: string[];
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  isActive: boolean;
  // The first active photo, a photo of an inactive model else; null: none
  photo: { url: string; thumbUrl: string | null } | null;
  // Active variants
  variants: number;
  // The lowest primary price of an active variant
  price: ShownPrice | null;
  // The fresh stock of the active variants together; null: none known
  stock: number | null;
  offers: OfferKind[];
}

export interface CatalogPage {
  total: number;
  page: number;
  pageSize: number;
  items: CatalogItem[];
}

export interface CatalogModel {
  modelId: number;
  source: CatalogSource;
  code: string;
  // The texts in German where the source gives it; textLanguage is the name's (the description and the material come
  // in it as a rule) and categoryLanguage the path's, for the screen's lang attribute
  name: string | null;
  description: string | null;
  material: string | null;
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  brand: string | null;
  dimensions: string | null;
  // Decimal as text
  weightGrams: string | null;
  countryOfOrigin: string | null;
  category: string[];
  // Codes of the shared list (src/suppliers/printing.ts)
  printTechniques: string[];
  isActive: boolean;
  // ISO times
  firstSeenAt: string;
  deactivatedAt: string | null;
  pageUrl: string | null;
  // A competitor's product: when the collection service last saw its page, ISO (src/competitors/normalize.ts); else null
  collectedAt: string | null;
  // A competitor's product: the price of each quantity of its variants together; null: it has none, or a supplier's model
  dailyPrice: DailyPrice | null;
  // Every active photo, in the supplier's order
  photos: ResultPhoto[];
  // The active variants with fresh stock and the primary price, as on a search's card
  variants: ResultVariant[];
}

export interface CatalogService {
  page(query: CatalogQuery): Promise<CatalogPage>;
  // null: no such model
  model(modelId: number): Promise<CatalogModel | null>;
  // Empty lists for a model with no match, or no such model
  matches(modelId: number): Promise<ModelMatches>;
  // A person's word on a pair of the model, then its matches; MatchNotFound, MatchInputError, MatchesFull
  decide(modelId: number, matchedModelId: number, isSame: boolean): Promise<ModelMatches>;
}

// The prices of variant v a card shows (itemsSql, low)
const SHOWN_PRICE = Prisma.sql`pr.variant_id = v.id AND pr.is_primary AND pr.is_active`;

// Of model m: its card's price, the lowest of its active variants, in the range (owner's decision 2027-01-01: with any
// variant's, «1 до 2» showed cards of 0.26). One list of models and not a subquery on each: 0.2 s a count against 2 s on
// 84 thousand models (EXPLAIN 2027-01-01, docs/integrations.md, «Каталог»)
function priceFilter({ min, max }: CatalogQuery["price"], scope: SourceScope): Prisma.Sql[] {
  const bounds = [
    ...(min === undefined ? [] : [Prisma.sql`min(pr.amount) >= ${min}::numeric`]),
    ...(max === undefined ? [] : [Prisma.sql`min(pr.amount) <= ${max}::numeric`]),
  ];
  return bounds.length ? [Prisma.sql`m.id IN (SELECT v.model_id FROM variant v JOIN price pr ON ${SHOWN_PRICE}
    JOIN source s ON s.id = v.source_id WHERE ${Prisma.join([...scopeFilters(scope), Prisma.sql`v.is_active`], " AND ")}
    GROUP BY v.model_id HAVING ${Prisma.join(bounds, " AND ")})`] : [];
}

// On product_model m joined with source s
export function catalogWhere(query: CatalogQuery, filters: StoreFilters, freshRuns: FreshRuns): Prisma.Sql {
  const parts = [...placeFilters(filters, query.scope), ...scopeFilters(query.scope), ...priceFilter(query.price, query.scope)];
  const hasVariantFilter = query.filters.minStock !== undefined || query.offers.length > 0;
  if (!query.isInactiveShown) parts.push(Prisma.sql`m.is_active`);
  if (!query.isInactiveShown || hasVariantFilter) {
    parts.push(Prisma.sql`EXISTS (SELECT 1 FROM variant v WHERE v.model_id = m.id AND v.is_active
      ${stockFilter(query.filters.minStock, freshRuns)} ${offerFilter(query.offers)})`);
  }
  // The name in every language the model has: managers copy it from the supplier's German site, and Axpol, Blue
  // Collection, Easy Gifts and Macma give a German name beside the English one (feedback 2026-12-02, item 1).
  // The SKUs as one list of models and not an EXISTS on each: with that one the planner read all 84 thousand models one by
  // one through their index, 1.1 s a page against 0.3 s (EXPLAIN 2026-12-31, docs/integrations.md, «Каталог»). DISTINCT
  // keeps the planner's estimate of the list under work_mem * hash_mem_multiplier: past it Postgres would not hash the
  // list but go through the whole of it for each model
  for (const word of query.words) {
    const pattern = containsPattern(word);
    parts.push(Prisma.sql`(m.code ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM jsonb_each_text(m.name) n WHERE n.value ILIKE ${pattern})
      OR m.id IN (SELECT DISTINCT w.model_id FROM variant w WHERE w.sku ILIKE ${pattern}))`);
  }
  return parts.length ? Prisma.join(parts, " AND ") : Prisma.sql`true`;
}

// Ties and models without a price or stock keep the code's order; those go last whichever the direction
export function catalogOrderBy(order: CatalogOrder, freshRuns: FreshRuns): Prisma.Sql {
  const lowestPrice = Prisma.sql`(SELECT min(pr.amount) FROM variant v
    JOIN price pr ON ${SHOWN_PRICE} WHERE v.model_id = m.id AND v.is_active)`;
  const stock = Prisma.sql`(SELECT sum(st.in_stock) FROM variant v
    JOIN stock st ON st.variant_id = v.id AND ${freshStock(freshRuns)} WHERE v.model_id = m.id AND v.is_active)`;
  const byCode = Prisma.sql`m.code, s.code, m.id`;
  switch (order) {
    case "code":
      return byCode;
    case "price-asc":
      return Prisma.sql`${lowestPrice} ASC NULLS LAST, ${byCode}`;
    case "price-desc":
      return Prisma.sql`${lowestPrice} DESC NULLS LAST, ${byCode}`;
    case "stock-desc":
      return Prisma.sql`${stock} DESC NULLS LAST, ${byCode}`;
    case "newest":
      return Prisma.sql`m.first_seen_at DESC, m.id DESC`;
  }
}

interface ItemRow {
  modelId: number;
  sourceCode: string;
  sourceName: string;
  sourceKind: SourceKind;
  code: string;
  name: string | null;
  category: unknown;
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  isActive: boolean;
  photoUrl: string | null;
  thumbSha256: string | null;
  variants: number;
  stock: number | null;
  offers: string[] | null;
  priceAmount: string | null;
  priceCurrency: string | null;
  priceMinQuantity: number | null;
  // The source's source_settings.discount_percent (src/competitors/online-discount.ts, onlineDiscountOf)
  savedDiscount: number | null;
}

const isOffer = (value: string): value is OfferKind => value === "promotion" || value === "sale";

// A competitor's cover as our copy's address, as shownPhotos gives its photos (src/search/results.ts); an own product's
// cover too
export function coverOf({ sourceKind, photoUrl, thumbSha256 }: Pick<ItemRow, "sourceKind" | "photoUrl" | "thumbSha256">):
  CatalogItem["photo"] {
  const thumb = thumbUrl(thumbSha256);
  if (photoUrl === null) return null;
  if (sourceKind === "supplier") return { url: photoUrl, thumbUrl: thumb };
  return thumb === null ? null : { url: thumb, thumbUrl: thumb };
}

export function catalogItem(row: ItemRow): CatalogItem {
  return {
    modelId: row.modelId,
    source: { code: row.sourceCode, name: row.sourceName, kind: row.sourceKind },
    code: row.code,
    name: row.name,
    category: categoryOf(row.category),
    textLanguage: row.textLanguage,
    categoryLanguage: row.categoryLanguage,
    isActive: row.isActive,
    photo: coverOf(row),
    variants: row.variants,
    price: row.priceAmount !== null && row.priceCurrency !== null && row.priceMinQuantity !== null
      ? withOnlinePrice({ amount: row.priceAmount, currency: row.priceCurrency, minQuantity: row.priceMinQuantity },
        onlineDiscountOf(row.sourceCode, row.savedDiscount)) : null,
    stock: row.stock,
    offers: (row.offers ?? []).filter(isOffer).sort(),
  };
}

// A page in three reads whatever its size: the count, the ids in order, the cards of those ids. Each holds its
// connection no longer than a search's query (src/search/store.ts): past it the database stops the read and the API
// answers 504, so a few heavy pages at once cannot keep the pool from the sign-in and the search
async function readPage(db: PrismaClient, query: CatalogQuery): Promise<CatalogPage> {
  const [freshRuns, filters] = await Promise.all([readFreshRuns(db), resolveFilters(db, query.filters)]);
  const where = catalogWhere(query, filters, freshRuns);
  const offset = (query.page - 1) * CATALOG_PAGE_SIZE;
  const timeout = timeoutSettings(STATEMENT_TIMEOUT);
  const [counted, ids] = await Promise.all([
    readInTransaction<{ total: number }>(db, timeout, Prisma.sql`
      SELECT count(*)::integer AS total FROM product_model m JOIN source s ON s.id = m.source_id WHERE ${where}`),
    readInTransaction<{ id: number }>(db, timeout, Prisma.sql`
      SELECT m.id FROM product_model m JOIN source s ON s.id = m.source_id WHERE ${where}
      ORDER BY ${catalogOrderBy(query.order, freshRuns)} LIMIT ${CATALOG_PAGE_SIZE} OFFSET ${offset}`),
  ]);
  const modelIds = ids.map((row) => row.id);
  const byId = await readItems(db, modelIds, freshRuns, query.words);
  return {
    total: counted[0]?.total ?? 0, page: query.page, pageSize: CATALOG_PAGE_SIZE,
    items: modelIds.flatMap((id) => byId.get(id) ?? []),
  };
}

// One read whatever the number of models; a model not in the database is not in the map
async function readItems(db: PrismaClient, modelIds: number[], freshRuns: FreshRuns, words: string[] = []):
  Promise<Map<number, CatalogItem>> {
  if (!modelIds.length) return new Map();
  const rows = await readInTransaction<ItemRow>(db, timeoutSettings(STATEMENT_TIMEOUT), itemsSql(modelIds, freshRuns, words));
  return new Map(rows.map((row) => [row.modelId, catalogItem(row)]));
}

// These models as a catalogue page shows them, by id: the own products' card lists its linked models so (stage 9)
export async function readCatalogItems(db: PrismaClient, modelIds: number[]): Promise<Map<number, CatalogItem>> {
  return modelIds.length ? readItems(db, modelIds, await readFreshRuns(db)) : new Map();
}

// The cover's order: an active photo, one that failed last; then a photo of a variant whose SKU a word of the text is
// (words come lower-case, src/catalog/request.ts), as the search's card does: "16225-02" showed the white of 16225-01
// (feedback 2026-12-02 item 8, owner's decision 2026-12-06)
export function coverOrder(words: string[]): Prisma.Sql {
  const named = words.length ? [Prisma.sql`EXISTS (SELECT 1 FROM photo_variant pv JOIN variant v ON v.id = pv.variant_id
    WHERE pv.photo_id = p.id AND lower(v.sku) = ANY(${words}::text[])) DESC`] : [];
  return Prisma.join([Prisma.sql`p.is_active DESC`, FAILED_PHOTO_LAST, ...named, Prisma.sql`p.position`, Prisma.sql`p.id`], ", ");
}

function itemsSql(modelIds: number[], freshRuns: FreshRuns, words: string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT m.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", s.kind::text AS "sourceKind", m.code,
      ${NAME} AS name, ${CATEGORY} AS category, ${TEXT_LANGUAGE} AS "textLanguage", ${CATEGORY_LANGUAGE} AS "categoryLanguage",
      m.is_active AS "isActive", cover.url AS "photoUrl",
      cover.thumb_sha256 AS "thumbSha256",
      agg.variants, agg.stock, agg.offers, low.amount::text AS "priceAmount", low.currency AS "priceCurrency",
      low.min_quantity AS "priceMinQuantity", ss.discount_percent::integer AS "savedDiscount"
    FROM product_model m JOIN source s ON s.id = m.source_id LEFT JOIN source_settings ss ON ss.source_id = s.id
    LEFT JOIN LATERAL (SELECT p.url, p.thumb_sha256 FROM photo p WHERE p.model_id = m.id AND (p.is_active OR NOT m.is_active)
        AND ${SHOWN_PHOTO}
      ORDER BY ${coverOrder(words)} LIMIT 1) cover ON true
    LEFT JOIN LATERAL (SELECT count(*)::integer AS variants, sum(st.in_stock)::integer AS stock,
        array_agg(DISTINCT v.offer::text) FILTER (WHERE v.offer IS NOT NULL) AS offers
      FROM variant v LEFT JOIN stock st ON st.variant_id = v.id AND ${freshStock(freshRuns)}
      WHERE v.model_id = m.id AND v.is_active) agg ON true
    LEFT JOIN LATERAL (SELECT pr.amount, pr.currency, pr.min_quantity FROM variant v
      JOIN price pr ON ${SHOWN_PRICE}
      WHERE v.model_id = m.id AND v.is_active ORDER BY pr.amount, pr.id LIMIT 1) low ON true
    WHERE m.id = ANY(${modelIds}::integer[])`;
}

interface ModelRow {
  modelId: number;
  sourceCode: string;
  sourceName: string;
  sourceKind: SourceKind;
  // A competitor's page and when the collection service last saw it, as it gives them
  ownPageUrl: string | null;
  seenAt: string | null;
  // Its attributes the daily price is read by (src/catalog/daily-price.ts)
  priceTerms: string | null;
  isAnyQuantity: string | null;
  quantityStep: string | null;
  deliveryPrice: string | null;
  // The source's source_settings.discount_percent (src/competitors/online-discount.ts, onlineDiscountOf)
  savedDiscount: number | null;
  code: string;
  // The feed's own id of the model, for its supplier page only (src/suppliers/page-url.ts)
  externalId: string | null;
  name: string | null;
  description: string | null;
  material: string | null;
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  brand: string | null;
  dimensions: string | null;
  weightGrams: string | null;
  countryOfOrigin: string | null;
  category: unknown;
  printTechniques: string[];
  isActive: boolean;
  firstSeenAt: Date;
  deactivatedAt: Date | null;
}

async function readModel(db: PrismaClient, modelId: number): Promise<CatalogModel | null> {
  const [models, photos, freshRuns] = await Promise.all([
    db.$queryRaw<ModelRow[]>`
      SELECT m.id AS "modelId", s.code AS "sourceCode", s.name AS "sourceName", s.kind::text AS "sourceKind", m.code,
        m.external_id AS "externalId", ${NAME} AS name, ${shownText("m.description")} AS description,
        ${shownText("m.material")} AS material, ${TEXT_LANGUAGE} AS "textLanguage", ${CATEGORY_LANGUAGE} AS "categoryLanguage",
        m.brand, m.dimensions,
        m.weight_grams::text AS "weightGrams", m.country_of_origin AS "countryOfOrigin", ${CATEGORY} AS category,
        m.attributes->>'pageUrl' AS "ownPageUrl", m.attributes->>'seenAt' AS "seenAt",
        m.attributes->>'priceTerms' AS "priceTerms", m.attributes->>'isAnyQuantity' AS "isAnyQuantity",
        m.attributes->>'quantityStep' AS "quantityStep", m.attributes->>'delivery' AS "deliveryPrice",
        ss.discount_percent::integer AS "savedDiscount", coalesce(m.print_techniques, '{}') AS "printTechniques", m.is_active AS "isActive", m.first_seen_at AS "firstSeenAt",
        m.deactivated_at AS "deactivatedAt"
      FROM product_model m JOIN source s ON s.id = m.source_id LEFT JOIN source_settings ss ON ss.source_id = s.id
      WHERE m.id = ${modelId}`,
    db.$queryRaw<PhotoRow[]>`
      SELECT p.id, p.url, p.url_large AS "urlLarge", p.thumb_sha256 AS "thumbSha256",
        array(SELECT v.sku FROM photo_variant pv JOIN variant v ON v.id = pv.variant_id
          WHERE pv.photo_id = p.id AND v.is_active ORDER BY v.sku) AS skus
      FROM photo p JOIN product_model m ON m.id = p.model_id JOIN source s ON s.id = m.source_id
      WHERE p.model_id = ${modelId} AND (p.is_active OR NOT m.is_active) AND ${SHOWN_PHOTO}
      ORDER BY p.is_active DESC, ${FAILED_PHOTO_LAST}, p.position, p.id`,
    readFreshRuns(db),
  ]);
  const [model] = models;
  if (!model) return null;
  const rows = await readVariants(db, [modelId], freshRuns);
  const paged = pagedVariant(rows, undefined);
  const {
    sourceCode, sourceName, sourceKind, ownPageUrl, seenAt, savedDiscount, externalId, category, firstSeenAt, deactivatedAt,
    priceTerms, isAnyQuantity, quantityStep, deliveryPrice, ...rest
  } = model;
  const onlinePercent = onlineDiscountOf(sourceCode, savedDiscount);
  const variants = rows.map((row) => variantOf(row, onlinePercent));
  return {
    ...rest,
    source: { code: sourceCode, name: sourceName, kind: sourceKind },
    category: categoryOf(category),
    firstSeenAt: firstSeenAt.toISOString(),
    deactivatedAt: deactivatedAt?.toISOString() ?? null,
    pageUrl: sourceKind === "competitor" ? ownPageUrl : paged ? supplierPageUrl(sourceCode, { code: model.code, externalId }, paged) : null,
    collectedAt: sourceKind === "competitor" ? seenAt : null,
    dailyPrice: isCompetitorCode(sourceCode)
      ? dailyPriceOf(variants, { competitor: sourceCode, priceTerms, isAnyQuantity, quantityStep, deliveryPrice, onlinePercent }) : null,
    photos: shownPhotos(sourceKind, photos.map((photo) => resultPhoto(photo, null))),
    variants,
  };
}

export function createCatalogService(db: PrismaClient): CatalogService {
  return {
    page: (query) => readPage(db, query), model: (modelId) => readModel(db, modelId),
    matches: (modelId) => readMatches(db, modelId),
    async decide(modelId, matchedModelId, isSame) {
      await decideMatch(db, [modelId, matchedModelId], isSame);
      return readMatches(db, modelId);
    },
  };
}
