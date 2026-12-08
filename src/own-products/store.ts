// The own products of stages 6 and 9 and their links to the models of sources (docs/integrations.md, «Наш склад»). The
// list and the marks hold no purchase prices: a linked model is shown by its name and photo; the card of stage 9 does
// (src/own-products/assortment.ts).
import { shownPath, shownText } from "../catalog/shown-texts.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { OwnProductLinkType } from "../generated/prisma/enums.js";
import { thumbUrl } from "../photos/thumbs.js";
import { categoryOf } from "../search/results.js";
import { FAILED_PHOTO_LAST } from "../search/store.js";
import type { SourceKind } from "../suppliers/types.js";
import { type OwnProductCard, type OwnProductsPage, readOwnProductCard, readOwnProductsPage } from "./assortment.js";
import { OwnProductExists, OwnProductInputError, OwnProductNotFound } from "./errors.js";
import type { NewOwnProduct, OwnProductChange, OwnProductsQuery } from "./request.js";

// The list is read whole, with no pages: past these bounds the oldest products and links are left out, and it says it
// is not complete
const MAX_LISTED_PRODUCTS = 500;
const MAX_LISTED_LINKS = 5_000;
// The marks on result cards: a search shows up to 100 models, each linked to a few own products
const MAX_MODEL_LINKS = 1_000;
const UNIQUE_VIOLATION = "P2002";
const FOREIGN_KEY_VIOLATION = "P2003";
const RECORD_NOT_FOUND = "P2025";

export interface OwnProduct {
  id: number;
  name: string;
  code: string | null;
}

export interface LinkedModel {
  modelId: number;
  type: OwnProductLinkType;
  source: { code: string; name: string };
  code: string;
  name: string | null;
  category: string[];
  // false: the last import no longer found the model
  isActive: boolean;
  photoUrl: string | null;
  // The photo's reduced copy on this server (src/photos/thumbs.ts); null: none made yet
  photoThumbUrl: string | null;
}

export interface OwnProductEntry extends OwnProduct {
  links: LinkedModel[];
}

export interface OwnProductList {
  products: OwnProductEntry[];
  // false: more products or links than the list holds
  isComplete: boolean;
}

// A link as a result card shows it
export interface ModelLink {
  modelId: number;
  ownProductId: number;
  ownProductName: string;
  type: OwnProductLinkType;
}

export interface OwnProductsService {
  // The products not archived, for the link form and the menu's count
  list(): Promise<OwnProductList>;
  create(input: NewOwnProduct): Promise<OwnProduct>;
  // Links to the products not archived
  linksOfModels(modelIds: number[]): Promise<ModelLink[]>;
  // A repeat of the pair sets its type: there is one row per pair
  link(ownProductId: number, modelId: number, type: OwnProductLinkType): Promise<void>;
  // false: the pair was not linked. The model stops being the product's cover
  unlink(ownProductId: number, modelId: number): Promise<boolean>;
  // «Наш склад» (stage 9)
  page(query: OwnProductsQuery): Promise<OwnProductsPage>;
  // null: no such product
  card(id: number): Promise<OwnProductCard | null>;
  // OwnProductNotFound, OwnProductExists for a name or code taken, OwnProductInputError for a category not of the
  // shared list or a cover not linked
  change(id: number, change: OwnProductChange): Promise<void>;
}

export interface LinkedModelRow {
  ownProductId: number;
  modelId: number;
  type: OwnProductLinkType;
  sourceCode: string;
  sourceName: string;
  sourceKind: SourceKind;
  code: string;
  name: string | null;
  category: unknown;
  isActive: boolean;
  photoUrl: string | null;
  photoThumbSha256: string | null;
}

export function prismaCode(error: unknown): string | undefined {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
}

// The photos of a deactivated model stay in their table, so it keeps its picture; its active ones come first otherwise,
// one that failed last (src/search/store.ts).
// The texts in German where the source gives it, and a competitor's photo only as our copy, as the catalogue
// (src/catalog/store.ts)
function readLinkedModels(db: PrismaClient, ownProductIds: number[]): Promise<LinkedModelRow[]> {
  return db.$queryRaw<LinkedModelRow[]>`
    SELECT l.own_product_id AS "ownProductId", l.model_id AS "modelId", l.type::text AS type,
      s.code AS "sourceCode", s.name AS "sourceName", s.kind::text AS "sourceKind", m.code,
      ${shownText("m.name")} AS name, ${shownPath("m.category")} AS category,
      m.is_active AS "isActive", cover.url AS "photoUrl", cover.thumb_sha256 AS "photoThumbSha256"
    FROM own_product_link l
    JOIN product_model m ON m.id = l.model_id
    JOIN source s ON s.id = m.source_id
    LEFT JOIN LATERAL (
      SELECT p.url, p.thumb_sha256 FROM photo p WHERE p.model_id = m.id AND (s.kind = 'supplier' OR p.thumb_sha256 IS NOT NULL)
      ORDER BY p.is_active DESC, ${FAILED_PHOTO_LAST}, p.position, p.id LIMIT 1
    ) cover ON true
    WHERE l.own_product_id = ANY(${ownProductIds}::integer[])
    ORDER BY l.created_at DESC, l.model_id DESC
    LIMIT ${MAX_LISTED_LINKS + 1}`;
}

function linkedModelOf(row: LinkedModelRow): LinkedModel {
  return {
    modelId: row.modelId,
    type: row.type,
    source: { code: row.sourceCode, name: row.sourceName },
    code: row.code,
    name: row.name,
    category: categoryOf(row.category),
    isActive: row.isActive,
    photoUrl: row.sourceKind === "supplier" ? row.photoUrl : thumbUrl(row.photoThumbSha256),
    photoThumbUrl: thumbUrl(row.photoThumbSha256),
  };
}

export function assembleOwnProducts(products: OwnProduct[], links: LinkedModelRow[]): OwnProductList {
  const linksByProduct = new Map<number, LinkedModel[]>();
  for (const row of links.slice(0, MAX_LISTED_LINKS)) {
    const list = linksByProduct.get(row.ownProductId) ?? [];
    list.push(linkedModelOf(row));
    linksByProduct.set(row.ownProductId, list);
  }
  return {
    products: products.slice(0, MAX_LISTED_PRODUCTS)
      .map((product) => ({ ...product, links: linksByProduct.get(product.id) ?? [] })),
    isComplete: products.length <= MAX_LISTED_PRODUCTS && links.length <= MAX_LISTED_LINKS,
  };
}

export function createOwnProductsService(db: PrismaClient): OwnProductsService {
  return {
    async list() {
      // The newest first: while models are linked to a product just made, the form offers it at the top
      const products = await db.ownProduct.findMany({
        where: { isArchived: false }, select: { id: true, name: true, code: true }, orderBy: { id: "desc" },
        take: MAX_LISTED_PRODUCTS + 1,
      });
      const listed = products.slice(0, MAX_LISTED_PRODUCTS).map((product) => product.id);
      return assembleOwnProducts(products, await readLinkedModels(db, listed));
    },

    async create(input) {
      try {
        return await db.ownProduct.create({ data: input, select: { id: true, name: true, code: true } });
      } catch (error) {
        if (prismaCode(error) === UNIQUE_VIOLATION) {
          throw new OwnProductExists("another own product has this name or code");
        }
        throw error;
      }
    },

    async linksOfModels(modelIds) {
      const rows = await db.ownProductLink.findMany({
        where: { modelId: { in: modelIds }, ownProduct: { isArchived: false } },
        select: { modelId: true, ownProductId: true, type: true, ownProduct: { select: { name: true } } },
        orderBy: [{ createdAt: "asc" }, { ownProductId: "asc" }],
        take: MAX_MODEL_LINKS,
      });
      return rows.map(({ ownProduct, ...link }) => ({ ...link, ownProductName: ownProduct.name }));
    },

    async link(ownProductId, modelId, type) {
      try {
        // Prisma sends this as one INSERT ... ON CONFLICT (query log, 2026-10-30): a new pair linked twice at once does
        // not collide
        await db.ownProductLink.upsert({
          where: { ownProductId_modelId: { ownProductId, modelId } },
          create: { ownProductId, modelId, type },
          update: { type },
        });
      } catch (error) {
        if (prismaCode(error) === FOREIGN_KEY_VIOLATION) throw new OwnProductNotFound("no such own product or model");
        throw error;
      }
    },

    async unlink(ownProductId, modelId) {
      const [{ count }] = await db.$transaction([
        db.ownProductLink.deleteMany({ where: { ownProductId, modelId } }),
        db.ownProduct.updateMany({ where: { id: ownProductId, coverModelId: modelId }, data: { coverModelId: null } }),
      ]);
      return count > 0;
    },

    page: (query) => readOwnProductsPage(db, query),
    card: (id) => readOwnProductCard(db, id),

    async change(id, change) {
      const { category, coverModelId, ...fields } = change;
      const data: Prisma.OwnProductUncheckedUpdateInput = { ...fields };
      if (category !== undefined) data.categoryId = category === null ? null : await categoryIdOf(db, category);
      if (coverModelId !== undefined) {
        if (coverModelId !== null) await checkCover(db, id, coverModelId);
        data.coverModelId = coverModelId;
      }
      try {
        await db.ownProduct.update({ where: { id }, data, select: { id: true } });
      } catch (error) {
        if (prismaCode(error) === RECORD_NOT_FOUND) throw new OwnProductNotFound("no such own product");
        if (prismaCode(error) === UNIQUE_VIOLATION) throw new OwnProductExists("another own product has this name or code");
        throw error;
      }
    },
  };
}

// A category of the shared list, not a group: an own product is one thing
async function categoryIdOf(db: PrismaClient, code: string): Promise<number> {
  const category = await db.category.findFirst({
    where: { code, isActive: true, parentId: { not: null } }, select: { id: true },
  });
  if (!category) throw new OwnProductInputError(`not a category of the shared list: ${code}`);
  return category.id;
}

// A model unlinked just after this check stays the chosen cover in the row, which the reads skip (assortment.ts)
async function checkCover(db: PrismaClient, id: number, modelId: number): Promise<void> {
  const [link, product] = await Promise.all([
    db.ownProductLink.findUnique({ where: { ownProductId_modelId: { ownProductId: id, modelId } }, select: { modelId: true } }),
    db.ownProduct.findUnique({ where: { id }, select: { id: true } }),
  ]);
  if (!product) throw new OwnProductNotFound("no such own product");
  if (!link) throw new OwnProductInputError("the cover is not a model linked to the product");
}
