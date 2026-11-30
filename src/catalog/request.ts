// The body of POST /api/catalog (docs/integrations.md, «Каталог»; decision 2026-11-29): the search's filters, words of a
// code or a name, a price range, offers, whether inactive models show, the order and the page. No vectors and no paid
// call: a page is a few reads of the database.
import { SearchInputError } from "../search/errors.js";
import { searchFiltersSchema } from "../search/request.js";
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
// Whose models: the suppliers' by default, as before stage 8 (decision 2026-11-30)
export const CATALOG_SCOPES = ["suppliers", "competitors", "all"] as const;
export type CatalogScope = (typeof CATALOG_SCOPES)[number];
const OFFERS: readonly OfferKind[] = ["promotion", "sale"];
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
    offers: { type: "array", minItems: 1, maxItems: OFFERS.length, uniqueItems: true, items: { type: "string", enum: OFFERS } },
    isInactiveShown: { type: "boolean" },
    scope: { type: "string", enum: CATALOG_SCOPES },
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
  scope?: CatalogScope;
  order?: CatalogOrder;
  page?: number;
}

export interface CatalogQuery {
  scope: CatalogScope;
  filters: SearchFilters;
  // Each is in the model's code, its name (English, a competitor's German) or one of its SKUs, whatever the case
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
  const price = body.price ?? {};
  if (price.min !== undefined && price.max !== undefined && price.min > price.max) {
    throw new SearchInputError("price.min is above price.max");
  }
  return {
    scope: body.scope ?? "suppliers", filters: body.filters ?? {}, words, price, offers: body.offers ?? [],
    isInactiveShown: body.isInactiveShown ?? false, order: body.order ?? "code", page: body.page ?? 1,
  };
}

// A word as a LIKE pattern anywhere in the text, its own % and _ taken as they are
export function containsPattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}
