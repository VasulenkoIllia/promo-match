// The body of POST /api/catalog (docs/integrations.md, «Каталог»; decision 2026-11-29): the search's filters, words of a
// code or a name, a price range, offers, whether inactive models show, the order and the page. No vectors and no paid
// call: a page is a few reads of the database.
import { SearchInputError } from "../search/errors.js";
import { offersSchema, searchFiltersSchema } from "../search/request.js";
import { DEFAULT_SCOPE, SOURCE_SCOPES, type SourceScope } from "../search/scope.js";
import type { SearchFilters } from "../search/store.js";
import type { OfferKind } from "../suppliers/types.js";

export const CATALOG_PAGE_SIZE = 48;
const MAX_TEXT_CHARS = 100;
const MAX_WORDS = 5;
// 48 thousand models at 48 a page, more than the catalogues hold (about 20 thousand, 2026-11-29)
const MAX_PAGE = 1_000;
const MAX_PRICE = 1_000_000;
export const CATALOG_ORDERS = ["code", "price-asc", "price-desc", "stock-desc", "newest"] as const;
export type CatalogOrder = (typeof CATALOG_ORDERS)[number];
const PRICE = { type: "number", minimum: 0, maximum: MAX_PRICE } as const;

export const catalogBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    filters: searchFiltersSchema,
    // No NUL: Postgres text cannot hold it
    text: { type: "string", maxLength: MAX_TEXT_CHARS, pattern: "^[^\\u0000]*$" },
    // Of the primary price, in the supplier's currency
    price: { type: "object", additionalProperties: false, minProperties: 1, properties: { min: PRICE, max: PRICE } },
    offers: offersSchema,
    isInactiveShown: { type: "boolean" },
    // Whose models (src/search/scope.ts); the search's filters carry their own, which the catalogue refuses
    scope: { type: "string", enum: SOURCE_SCOPES },
    order: { type: "string", enum: CATALOG_ORDERS },
    page: { type: "integer", minimum: 1, maximum: MAX_PAGE },
  },
} as const;

export interface CatalogBody {
  filters?: SearchFilters;
  text?: string;
  price?: { min?: number; max?: number };
  offers?: OfferKind[];
  isInactiveShown?: boolean;
  scope?: SourceScope;
  order?: CatalogOrder;
  page?: number;
}

export interface CatalogQuery {
  scope: SourceScope;
  filters: SearchFilters;
  // Each is in the model's code, its name in any language it has or one of its SKUs, whatever the case
  words: string[];
  price: { min?: number; max?: number };
  offers: OfferKind[];
  isInactiveShown: boolean;
  order: CatalogOrder;
  page: number;
}

export function parseCatalogBody(body: CatalogBody): CatalogQuery {
  const words = [...new Set((body.text ?? "").toLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length > MAX_WORDS) throw new SearchInputError(`at most ${MAX_WORDS} words, got ${words.length}`);
  // One place for each: a scope or offers in the filters too could say otherwise
  if (body.filters?.scope !== undefined) throw new SearchInputError("the catalogue takes its scope beside the filters, not in them");
  if (body.filters?.offers !== undefined) throw new SearchInputError("the catalogue takes its offers beside the filters, not in them");
  const price = body.price ?? {};
  if (price.min !== undefined && price.max !== undefined && price.min > price.max) {
    throw new SearchInputError("price.min is above price.max");
  }
  return {
    scope: body.scope ?? DEFAULT_SCOPE, filters: body.filters ?? {}, words, price, offers: body.offers ?? [],
    isInactiveShown: body.isInactiveShown ?? false, order: body.order ?? "code", page: body.page ?? 1,
  };
}

// A word for LIKE with its own % and _ taken as they are; Prisma's contains needs it too, it adds the outer % alone
export function escapeLike(word: string): string {
  return word.replace(/[\\%_]/g, (character) => `\\${character}`);
}

// A word as a LIKE pattern anywhere in the text
export function containsPattern(word: string): string {
  return `%${escapeLike(word)}%`;
}
