// «Наш склад», stage 9 (docs/integrations.md; owner's decision 2026-12-02): a page of own products with their cover and
// counts of links, and one product's card with its linked models as the catalogue shows them, side by side with the
// competitors' products matched by code, EAN or hand with its suppliers' models and not linked yet. Purchase prices beside the
// competitors' prices of other terms, never a verdict (decision 2026-11-30).
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { OwnProductLinkType } from "../generated/prisma/enums.js";
import { containsPattern } from "../catalog/request.js";
import { type CatalogItem, coverOf, readCatalogItems, SHOWN_PHOTO } from "../catalog/store.js";
import { type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import { FAILED_PHOTO_LAST, readSharedCategoryIds } from "../search/store.js";
import type { SourceKind } from "../suppliers/types.js";
import { OwnProductInputError } from "./errors.js";
import { OWN_PRODUCTS_PAGE_SIZE, type OwnProductOrder, type OwnProductsQuery } from "./request.js";

// A product links a few models; past these the card says it is not complete
const MAX_CARD_LINKS = 200;
const MAX_SUGGESTIONS = 50;

export interface OwnCategory {
  code: string;
  // Ukrainian, as the screen is
  name: string;
  groupName: string | null;
}

export interface OwnProductItem {
  id: number;
  name: string;
  code: string | null;
  category: OwnCategory | null;
  isArchived: boolean;
  // The cover model's first photo (src/catalog/store.ts, coverOf); null: no linked model has one
  cover: CatalogItem["photo"];
  links: { same: number; analog: number; suppliers: number; competitors: number };
}

export interface OwnProductsPage {
  total: number;
  page: number;
  pageSize: number;
  items: OwnProductItem[];
}

// The terms of a competitor's price and when the collection service saw its page; null for a supplier's model
interface OfferFacts {
  priceTerms: PriceTerms | null;
  // ISO, as the collection service gives it (src/competitors/normalize.ts)
  collectedAt: string | null;
}

export interface LinkedItem extends CatalogItem, OfferFacts {
  type: OwnProductLinkType;
  // ISO
  linkedAt: string;
}

export interface SuggestedItem extends CatalogItem, OfferFacts {
  // «same» when one of the product's «same» models is what the competitor sells, «analog» else
  type: OwnProductLinkType;
  // The product's models the competitor's product is paired with
  forModelIds: number[];
}

export interface OwnProductCard extends Omit<OwnProductItem, "cover" | "links"> {
  description: string | null;
  // ISO
  createdAt: string;
  updatedAt: string;
  // The model whose photo is the product's: the one chosen, else the first linked «same» with a photo, else any
  coverModelId: number | null;
  // The one chosen, while it stays linked; null: the rule above picks
  chosenCoverModelId: number | null;
  // In the order linked
  links: LinkedItem[];
  suggestions: SuggestedItem[];
  // false: more links or suggestions than the card holds
  isComplete: boolean;
}

export interface ProductRow {
  id: number;
  name: string;
  code: string | null;
  description: string | null;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  chosenCoverModelId: number | null;
  categoryCode: string | null;
  categoryName: string | null;
  groupName: string | null;
  coverModelId: number | null;
  coverKind: SourceKind | null;
  photoUrl: string | null;
  thumbSha256: string | null;
  same: number;
  analog: number;
  suppliers: number;
  competitors: number;
}

export interface LinkRow {
  modelId: number;
  type: OwnProductLinkType;
  linkedAt: Date;
  sourceCode: string;
  priceTerms: string | null;
  collectedAt: string | null;
}

export interface SuggestionRow {
  modelId: number;
  isSame: boolean;
  forModelIds: number[];
  sourceCode: string;
  priceTerms: string | null;
  collectedAt: string | null;
}

// Each own product o with its cover: the linked model chosen, while still linked, else the first «same», else the
// first linked, of those with a photo the screen may show; a photo that failed last (src/search/store.ts). One rule for
// the page and the card.
const COVER = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT l.model_id, s.kind::text AS kind, ph.url, ph.thumb_sha256 FROM own_product_link l
    JOIN product_model m ON m.id = l.model_id JOIN source s ON s.id = m.source_id
    JOIN LATERAL (SELECT p.url, p.thumb_sha256 FROM photo p WHERE p.model_id = m.id AND (p.is_active OR NOT m.is_active)
        AND ${SHOWN_PHOTO}
      ORDER BY p.is_active DESC, ${FAILED_PHOTO_LAST}, p.position, p.id LIMIT 1) ph ON true
    WHERE l.own_product_id = o.id
    ORDER BY l.model_id IS NOT DISTINCT FROM o.cover_model_id DESC, l.type = 'same' DESC, l.created_at, l.model_id
    LIMIT 1) cover ON true`;

const LINK_COUNTS = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE l.type = 'same')::integer AS same, count(*) FILTER (WHERE l.type = 'analog')::integer AS analog,
      count(*) FILTER (WHERE s.kind = 'supplier')::integer AS suppliers,
      count(*) FILTER (WHERE s.kind = 'competitor')::integer AS competitors
    FROM own_product_link l JOIN product_model m ON m.id = l.model_id JOIN source s ON s.id = m.source_id
    WHERE l.own_product_id = o.id) n ON true`;

function categoryOf(row: ProductRow): OwnCategory | null {
  return row.categoryCode === null ? null
    : { code: row.categoryCode, name: row.categoryName ?? row.categoryCode, groupName: row.groupName };
}

export function ownProductItem(row: ProductRow): OwnProductItem {
  return {
    id: row.id, name: row.name, code: row.code, category: categoryOf(row), isArchived: row.isArchived,
    cover: row.coverKind === null ? null : coverOf({ sourceKind: row.coverKind, photoUrl: row.photoUrl, thumbSha256: row.thumbSha256 }),
    links: { same: row.same, analog: row.analog, suppliers: row.suppliers, competitors: row.competitors },
  };
}

// As the catalogue's matches (src/catalog/matches.ts): the terms of a competitor this code knows; the date of any
// competitor's page, which the reads give for competitors only
function offerFacts({ sourceCode, priceTerms, collectedAt }: LinkRow | SuggestionRow): OfferFacts {
  return { priceTerms: priceTermsOf(sourceCode, priceTerms), collectedAt };
}

// A model that went from the database between the reads is left out
export function assembleCard(product: ProductRow, links: LinkRow[], suggestions: SuggestionRow[],
  items: Map<number, CatalogItem>): OwnProductCard {
  const linked = links.slice(0, MAX_CARD_LINKS).flatMap((row) => {
    const item = items.get(row.modelId);
    return item ? [{ ...item, ...offerFacts(row), type: row.type, linkedAt: row.linkedAt.toISOString() }] : [];
  });
  const suggested = suggestions.slice(0, MAX_SUGGESTIONS).flatMap((row) => {
    const item = items.get(row.modelId);
    return item ? [{
      ...item, ...offerFacts(row), type: row.isSame ? "same" as const : "analog" as const,
      forModelIds: row.forModelIds,
    }] : [];
  });
  const { chosenCoverModelId, coverModelId } = product;
  return {
    id: product.id, name: product.name, code: product.code, description: product.description, category: categoryOf(product),
    isArchived: product.isArchived, createdAt: product.createdAt.toISOString(), updatedAt: product.updatedAt.toISOString(),
    coverModelId,
    chosenCoverModelId: chosenCoverModelId !== null && links.some((row) => row.modelId === chosenCoverModelId) ? chosenCoverModelId : null,
    links: linked, suggestions: suggested,
    isComplete: links.length <= MAX_CARD_LINKS && suggestions.length <= MAX_SUGGESTIONS,
  };
}

// The products of these ids, in no order
function readProducts(db: PrismaClient, ids: number[]): Promise<ProductRow[]> {
  return db.$queryRaw<ProductRow[]>`
    SELECT o.id, o.name, o.code, o.description, o.is_archived AS "isArchived", o.created_at AS "createdAt",
      o.updated_at AS "updatedAt", o.cover_model_id AS "chosenCoverModelId",
      c.code AS "categoryCode", c.name->>'uk' AS "categoryName", g.name->>'uk' AS "groupName",
      cover.model_id AS "coverModelId", cover.kind AS "coverKind", cover.url AS "photoUrl", cover.thumb_sha256 AS "thumbSha256",
      n.same, n.analog, n.suppliers, n.competitors
    FROM own_product o
    LEFT JOIN category c ON c.id = o.category_id
    LEFT JOIN category g ON g.id = c.parent_id
    ${LINK_COUNTS}
    ${COVER}
    WHERE o.id = ANY(${ids}::integer[])`;
}

// The categories of a group or the category itself; OwnProductInputError for a code the shared list does not have
async function categoryIds(db: PrismaClient, code: string): Promise<number[]> {
  const ids = (await readSharedCategoryIds(db, [code])).flatMap((row) => (row.categoryId === null ? [] : [row.categoryId]));
  if (!ids.length) throw new OwnProductInputError(`unknown shared category: ${code}`);
  return ids;
}

// On own_product o
export function pageWhere(query: OwnProductsQuery, categories: number[] | null): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (!query.isArchivedShown) parts.push(Prisma.sql`NOT o.is_archived`);
  for (const word of query.words) {
    const pattern = containsPattern(word);
    parts.push(Prisma.sql`(o.name ILIKE ${pattern} OR o.code ILIKE ${pattern})`);
  }
  if (categories) parts.push(Prisma.sql`o.category_id = ANY(${categories}::integer[])`);
  const linked = Prisma.sql`EXISTS (SELECT 1 FROM own_product_link l WHERE l.own_product_id = o.id)`;
  if (query.links === "with") parts.push(linked);
  if (query.links === "without") parts.push(Prisma.sql`NOT ${linked}`);
  return parts.length ? Prisma.join(parts, " AND ") : Prisma.sql`true`;
}

// By name as Ukrainian sorts it (the database's ICU collation; its default is en_US)
function orderBy(order: OwnProductOrder): Prisma.Sql {
  return order === "name" ? Prisma.sql`o.name COLLATE "uk-x-icu", o.id` : Prisma.sql`o.id DESC`;
}

// A page in three reads whatever its size: the count, the ids in order, the products of those ids. A few thousand
// products at most (CLAUDE.local.md), so no index beyond the keys
export async function readOwnProductsPage(db: PrismaClient, query: OwnProductsQuery): Promise<OwnProductsPage> {
  const categories = query.category === null ? null : await categoryIds(db, query.category);
  const where = pageWhere(query, categories);
  const offset = (query.page - 1) * OWN_PRODUCTS_PAGE_SIZE;
  const [counted, ids] = await Promise.all([
    db.$queryRaw<{ total: number }[]>`SELECT count(*)::integer AS total FROM own_product o WHERE ${where}`,
    db.$queryRaw<{ id: number }[]>`
      SELECT o.id FROM own_product o WHERE ${where} ORDER BY ${orderBy(query.order)} LIMIT ${OWN_PRODUCTS_PAGE_SIZE} OFFSET ${offset}`,
  ]);
  const rows = ids.length ? await readProducts(db, ids.map((row) => row.id)) : [];
  const byId = new Map(rows.map((row) => [row.id, ownProductItem(row)]));
  return {
    total: counted[0]?.total ?? 0, page: query.page, pageSize: OWN_PRODUCTS_PAGE_SIZE,
    items: ids.flatMap((row) => byId.get(row.id) ?? []),
  };
}

// The card in four reads: the product, its links, the competitors' products to suggest, and those models as the
// catalogue shows them. null: no such product
export async function readOwnProductCard(db: PrismaClient, id: number): Promise<OwnProductCard | null> {
  const [products, links, suggestions] = await Promise.all([
    readProducts(db, [id]),
    db.$queryRaw<LinkRow[]>`
      SELECT l.model_id AS "modelId", l.type::text AS type, l.created_at AS "linkedAt", s.code AS "sourceCode",
        m.attributes->>'priceTerms' AS "priceTerms",
        CASE WHEN s.kind = 'competitor' THEN m.attributes->>'seenAt' END AS "collectedAt"
      FROM own_product_link l JOIN product_model m ON m.id = l.model_id JOIN source s ON s.id = m.source_id
      WHERE l.own_product_id = ${id}
      ORDER BY l.created_at, l.model_id
      LIMIT ${MAX_CARD_LINKS + 1}`,
    // Through the index on competitor_match.model_id; a product already linked is not suggested
    db.$queryRaw<SuggestionRow[]>`
      SELECT cm.competitor_model_id AS "modelId", bool_or(l.type = 'same') AS "isSame",
        array_agg(DISTINCT cm.model_id ORDER BY cm.model_id) AS "forModelIds", cs.code AS "sourceCode",
        c.attributes->>'priceTerms' AS "priceTerms", c.attributes->>'seenAt' AS "collectedAt"
      FROM own_product_link l
      JOIN competitor_match cm ON cm.model_id = l.model_id
      JOIN product_model c ON c.id = cm.competitor_model_id AND c.is_active
      JOIN source cs ON cs.id = c.source_id
      WHERE l.own_product_id = ${id}
        AND NOT EXISTS (SELECT 1 FROM own_product_link x WHERE x.own_product_id = ${id} AND x.model_id = cm.competitor_model_id)
      GROUP BY cm.competitor_model_id, cs.code, c.attributes->>'priceTerms', c.attributes->>'seenAt'
      ORDER BY cs.code, cm.competitor_model_id
      LIMIT ${MAX_SUGGESTIONS + 1}`,
  ]);
  const [product] = products;
  if (!product) return null;
  const items = await readCatalogItems(db, [...links, ...suggestions].map((row) => row.modelId));
  return assembleCard(product, links, suggestions, items);
}
