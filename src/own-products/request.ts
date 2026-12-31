// The input of the own products API (stages 6 and 9): the JSON schemas of src/own-products/routes.ts, then what they
// cannot check. Ids are integer columns: past the bound the database would fail instead of answering that nothing is there.
import { OwnProductLinkType } from "../generated/prisma/enums.js";
import { MAX_LIMIT } from "../search/request.js";
import { OwnProductInputError } from "./errors.js";

const MAX_ID = 2_147_483_647;
const MAX_NAME_CHARS = 200;
const MAX_CODE_CHARS = 60;
const MAX_DESCRIPTION_CHARS = 2_000;
// A category's code of the shared list (data/categories), as the search's filter takes it
const MAX_CATEGORY_CHARS = 100;
const MAX_TEXT_CHARS = 100;
const MAX_WORDS = 5;
// 48 thousand products at 48 a page: past what the card plans (up to 10 thousand, CLAUDE.local.md)
const MAX_PAGE = 1_000;
export const OWN_PRODUCTS_PAGE_SIZE = 48;
// Postgres text cannot hold it: the insert would fail with a 500
const NO_NUL = "^[^\\u0000]*$";
const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;
const NAME = { type: "string", maxLength: MAX_NAME_CHARS, pattern: NO_NUL } as const;
const CODE = { type: "string", maxLength: MAX_CODE_CHARS, pattern: NO_NUL } as const;
export const OWN_PRODUCT_ORDERS = ["newest", "name"] as const;
export type OwnProductOrder = (typeof OWN_PRODUCT_ORDERS)[number];
// Whether the products have linked models at all
export const LINK_FILTERS = ["with", "without"] as const;
export type LinkFilter = (typeof LINK_FILTERS)[number];

export const ownProductBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["name"],
  properties: { name: NAME, code: CODE },
} as const;

export interface OwnProductBody {
  name: string;
  code?: string;
}

export const linkParamsSchema = {
  type: "object",
  required: ["ownProductId", "modelId"],
  properties: { ownProductId: ID, modelId: ID },
} as const;

export interface LinkParams {
  ownProductId: number;
  modelId: number;
}

export const linkBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["type"],
  properties: { type: { type: "string", enum: Object.values(OwnProductLinkType) } },
} as const;

export interface LinkBody {
  type: OwnProductLinkType;
}

// ?modelIds=1&modelIds=2: the models a search shows, at most its limit
export const modelLinksQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["modelIds"],
  properties: { modelIds: { type: "array", items: ID, minItems: 1, maxItems: MAX_LIMIT } },
} as const;

export interface ModelLinksQuery {
  modelIds: number[];
}

export interface NewOwnProduct {
  name: string;
  code: string | null;
}

function tidied(text: string | undefined): string {
  return text?.replaceAll(/\s+/g, " ").trim() ?? "";
}

export function parseOwnProduct(body: OwnProductBody): NewOwnProduct {
  const name = tidied(body.name);
  if (!name) throw new OwnProductInputError("give the product a name");
  return { name, code: tidied(body.code) || null };
}

export const productParamsSchema = {
  type: "object", required: ["ownProductId"], properties: { ownProductId: ID },
} as const;

export interface ProductParams {
  ownProductId: number;
}

// GET /api/own-products/page: the querystring
export const pageQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", maxLength: MAX_TEXT_CHARS, pattern: NO_NUL },
    // A group or a category of the shared list
    category: { type: "string", minLength: 1, maxLength: MAX_CATEGORY_CHARS, pattern: NO_NUL },
    links: { type: "string", enum: LINK_FILTERS },
    isArchivedShown: { type: "boolean" },
    order: { type: "string", enum: OWN_PRODUCT_ORDERS },
    page: { type: "integer", minimum: 1, maximum: MAX_PAGE },
  },
} as const;

export interface PageQuery {
  text?: string;
  category?: string;
  links?: LinkFilter;
  isArchivedShown?: boolean;
  order?: OwnProductOrder;
  page?: number;
}

export interface OwnProductsQuery {
  // Each is in the product's name or code, whatever the case
  words: string[];
  category: string | null;
  links: LinkFilter | null;
  isArchivedShown: boolean;
  order: OwnProductOrder;
  page: number;
}

export function parsePageQuery(query: PageQuery): OwnProductsQuery {
  const words = [...new Set((query.text ?? "").toLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length > MAX_WORDS) throw new OwnProductInputError(`at most ${MAX_WORDS} words, got ${words.length}`);
  return {
    words, category: query.category ?? null, links: query.links ?? null, isArchivedShown: query.isArchivedShown ?? false,
    order: query.order ?? "newest", page: query.page ?? 1,
  };
}

// PATCH /api/own-products/:ownProductId: the fields to change, at least one; null clears a field that may be empty
export const changeBodySchema = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: NAME,
    code: CODE,
    description: { type: "string", maxLength: MAX_DESCRIPTION_CHARS, pattern: NO_NUL },
    category: { type: ["string", "null"], minLength: 1, maxLength: MAX_CATEGORY_CHARS, pattern: NO_NUL },
    // Not anyOf: the coercion of types would make 0, which the id refuses, a null
    coverModelId: { type: ["integer", "null"], minimum: 1, maximum: MAX_ID },
    isArchived: { type: "boolean" },
  },
} as const;

export interface ChangeBody {
  name?: string;
  code?: string;
  description?: string;
  category?: string | null;
  coverModelId?: number | null;
  isArchived?: boolean;
}

// What a change sets; an absent key stays as it is. The category goes as its code: the store finds its id
export interface OwnProductChange {
  name?: string;
  code?: string | null;
  description?: string | null;
  category?: string | null;
  coverModelId?: number | null;
  isArchived?: boolean;
}

// The description keeps its lines: only the spaces at the ends of each go, and runs of blank lines become one
export function tidiedText(text: string): string | null {
  const lines = text.replaceAll("\r\n", "\n").split("\n").map((line) => line.trim());
  return lines.join("\n").replaceAll(/\n{3,}/g, "\n\n").trim() || null;
}

export function parseChange(body: ChangeBody): OwnProductChange {
  const change: OwnProductChange = {};
  if (body.name !== undefined) {
    const name = tidied(body.name);
    if (!name) throw new OwnProductInputError("give the product a name");
    change.name = name;
  }
  if (body.code !== undefined) change.code = tidied(body.code) || null;
  if (body.description !== undefined) change.description = tidiedText(body.description);
  if (body.category !== undefined) change.category = body.category;
  if (body.coverModelId !== undefined) change.coverModelId = body.coverModelId;
  if (body.isArchived !== undefined) change.isArchived = body.isArchived;
  return change;
}
