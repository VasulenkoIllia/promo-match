// The input of the price comparisons API: the JSON schemas of src/price-comparisons/routes.ts, then what they cannot
// check. Ids are integer columns: past the bound the database would fail instead of answering that nothing is there.
import { COMPETITOR_CODES, type CompetitorCode } from "../competitors/supplier-codes.js";
import { ComparisonPrinting } from "../generated/prisma/enums.js";
import { ComparisonInputError } from "./errors.js";

const MAX_ID = 2_147_483_647;
const MAX_NAME_CHARS = 120;
// As the migration price_comparisons checks it
const MAX_QUANTITIES = 5;
const MAX_QUANTITY = 1_000_000;
// 250 is the quantity nearly every page of competitor-a opens with, the only one its daily price is of
const DEFAULT_QUANTITIES: readonly number[] = [100, 250, 500];
// Postgres text cannot hold it: the insert would fail with a 500
const NO_NUL = "^[^\\u0000]*$";
const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;
const NAME = { type: "string", maxLength: MAX_NAME_CHARS, pattern: NO_NUL } as const;

export const comparisonParamsSchema = {
  type: "object", required: ["comparisonId"], properties: { comparisonId: ID },
} as const;

export interface ComparisonParams {
  comparisonId: number;
}

export const itemParamsSchema = {
  type: "object", required: ["comparisonId", "modelId"], properties: { comparisonId: ID, modelId: ID },
} as const;

export interface ItemParams extends ComparisonParams {
  modelId: number;
}

// enum without type: Fastify would read a null or a "false" as false, and a product would stand alone or go unasked
const FLAG = { enum: [true, false] } as const;

// PUT of a product. No body, as a page opened before this sends it: with its pairs. supplierModelId: whose purchase price
// a competitor's product of several suppliers is compared with
export const newItemBodySchema = {
  type: ["object", "null"], additionalProperties: false, properties: { isPaired: FLAG, supplierModelId: ID },
} as const;

export interface NewItemBody {
  isPaired?: boolean;
  supplierModelId?: number;
}

export const itemBodySchema = {
  type: "object", additionalProperties: false, required: ["isPaired"], properties: { isPaired: FLAG },
} as const;

export interface ItemBody {
  isPaired: boolean;
}

export const offerParamsSchema = {
  type: "object", required: ["comparisonId", "modelId", "offerModelId"], properties: { comparisonId: ID, modelId: ID, offerModelId: ID },
} as const;

export interface OfferParams extends ItemParams {
  offerModelId: number;
}

export const offerBodySchema = {
  type: "object", additionalProperties: false, required: ["isShown"], properties: { isShown: FLAG },
} as const;

export interface OfferBody {
  isShown: boolean;
}

export const listQuerySchema = {
  type: "object", additionalProperties: false, properties: { isArchivedShown: { type: "boolean" } },
} as const;

export interface ListQuery {
  isArchivedShown?: boolean;
}

export const comparisonBodySchema = {
  type: "object", additionalProperties: false, required: ["name"], properties: { name: NAME },
} as const;

export interface ComparisonBody {
  name: string;
}

export interface NewComparison {
  name: string;
  quantities: number[];
}

function nameOf(text: string): string {
  const name = text.replaceAll(/\s+/g, " ").trim();
  if (!name) throw new ComparisonInputError("give the comparison a name");
  return name;
}

export function parseComparison(body: ComparisonBody): NewComparison {
  return { name: nameOf(body.name), quantities: [...DEFAULT_QUANTITIES] };
}

// PATCH: the fields to change, at least one
export const changeBodySchema = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: NAME,
    quantities: {
      type: "array", minItems: 1, maxItems: MAX_QUANTITIES, uniqueItems: true,
      items: { type: "integer", minimum: 1, maximum: MAX_QUANTITY },
    },
    // Empty: every competitor
    competitors: { type: "array", maxItems: COMPETITOR_CODES.length, uniqueItems: true, items: { type: "string", enum: COMPETITOR_CODES } },
    printing: { type: "string", enum: Object.values(ComparisonPrinting) },
    isArchived: { type: "boolean" },
  },
} as const;

export interface ComparisonChange {
  name?: string;
  quantities?: number[];
  competitors?: CompetitorCode[];
  printing?: ComparisonPrinting;
  isArchived?: boolean;
}

export function parseChange(body: ComparisonChange): ComparisonChange {
  return {
    ...body,
    ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
    ...(body.quantities ? { quantities: [...body.quantities].sort((left, right) => left - right) } : {}),
  };
}
