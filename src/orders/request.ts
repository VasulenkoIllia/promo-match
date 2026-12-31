// The input of the orders API (docs/integrations.md, «Замовлення»): the JSON schemas of src/orders/routes.ts, then what
// they cannot check. Money and percents come as text, so no float is between the screen and the database. The text to look
// for comes in a body, never in a URL: it is a client's name as often as not.
import { ClientOrderStatus } from "../generated/prisma/enums.js";
import { OrderInputError } from "./errors.js";

const MAX_ID = 2_147_483_647;
const MAX_SEARCH_CHARS = 100;
const MAX_WORDS = 5;
const MAX_PAGE = 1_000;
const MAX_SKU_CHARS = 200;
// As the migration client_orders checks them
const MAX_QUANTITY = 1_000_000;
const MAX_DISCOUNT_PERCENT = 100;
const MAX_MARKUP_PERCENT = 1_000;
// Of one product: an offer with more would not be read
export const MAX_QUANTITIES = 10;
// Postgres text cannot hold it: the read would fail with a 500
const NO_NUL = "^[^\\u0000]*$";

const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;
const QUANTITY = { type: "integer", minimum: 1, maximum: MAX_QUANTITY } as const;
// The integer digits of the columns numeric(12,4), which numeric(12,2) holds too, and their decimals: a further one would
// be rounded away without a word. A null is no text, so it fails unless the type names it
const COST_PATTERN = "^\\d{1,8}(\\.\\d{1,4})?$";
const CENTS_PATTERN = "^\\d{1,8}(\\.\\d{1,2})?$";
const PERCENT_PATTERN = "^\\d{1,4}(\\.\\d{1,2})?$";

export const orderParamsSchema = { type: "object", required: ["orderId"], properties: { orderId: ID } } as const;

export interface OrderParams {
  orderId: number;
}

export const orderItemParamsSchema = {
  type: "object", required: ["orderId", "itemId"], properties: { orderId: ID, itemId: ID },
} as const;

export interface OrderItemParams extends OrderParams {
  itemId: number;
}

export const orderQuantityParamsSchema = {
  type: "object", required: ["orderId", "itemId", "quantityId"], properties: { orderId: ID, itemId: ID, quantityId: ID },
} as const;

export interface OrderQuantityParams extends OrderItemParams {
  quantityId: number;
}

export const ordersPageBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", maxLength: MAX_SEARCH_CHARS, pattern: NO_NUL },
    status: { type: "string", enum: Object.values(ClientOrderStatus) },
    page: { type: "integer", minimum: 1, maximum: MAX_PAGE },
  },
} as const;

export interface OrdersPageBody {
  text?: string;
  status?: ClientOrderStatus;
  page?: number;
}

export interface OrdersQuery {
  // Each is the order's number, or in its client or one of its products, whatever the case
  words: string[];
  // null: any
  status: ClientOrderStatus | null;
  page: number;
}

export function parseOrdersQuery({ text, status, page }: OrdersPageBody): OrdersQuery {
  const words = [...new Set((text ?? "").toLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length > MAX_WORDS) throw new OrderInputError(`at most ${MAX_WORDS} words, got ${words.length}`);
  return { words, status: status ?? null, page: page ?? 1 };
}

// The number an order has: its id; null: the word is none
export function orderNumberOf(word: string): number | null {
  const number = /^\d{1,10}$/.test(word) ? Number(word) : 0;
  return number >= 1 && number <= MAX_ID ? number : null;
}

export const newOrderBodySchema = {
  type: "object", additionalProperties: false, required: ["clientId"], properties: { clientId: ID },
} as const;

export const changeOrderBodySchema = {
  type: "object", additionalProperties: false, minProperties: 1,
  properties: { clientId: ID, status: { type: "string", enum: Object.values(ClientOrderStatus) } },
} as const;

export interface OrderChange {
  clientId?: number;
  status?: ClientOrderStatus;
}

export const newItemBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["quantities"],
  properties: {
    ownProductId: ID,
    modelId: ID,
    sku: { type: "string", minLength: 1, maxLength: MAX_SKU_CHARS, pattern: NO_NUL },
    quantities: { type: "array", items: QUANTITY, minItems: 1, maxItems: MAX_QUANTITIES, uniqueItems: true },
  },
} as const;

export interface NewItemBody {
  ownProductId?: number;
  modelId?: number;
  sku?: string;
  quantities: number[];
}

// A variant of a supplier's model by its SKU
export interface VariantChoice {
  modelId: number;
  sku: string;
}

export interface NewItem {
  // One of the two at least
  ownProductId: number | null;
  variant: VariantChoice | null;
  // Ascending
  quantities: number[];
}

export function parseNewItem({ ownProductId, modelId, sku, quantities }: NewItemBody): NewItem {
  if ((modelId === undefined) !== (sku === undefined)) throw new OrderInputError("give modelId and sku together");
  if (ownProductId === undefined && modelId === undefined) throw new OrderInputError("give a product of ours or a supplier's variant");
  return {
    ownProductId: ownProductId ?? null,
    variant: modelId === undefined || sku === undefined ? null : { modelId, sku },
    quantities: [...quantities].sort((left, right) => left - right),
  };
}

export const changeItemBodySchema = {
  type: "object", additionalProperties: false, required: ["discountPercent"],
  properties: { discountPercent: { type: "string", pattern: PERCENT_PATTERN } },
} as const;

export interface ItemChange {
  discountPercent: string;
}

function checkPercent(key: string, value: string | null | undefined, maximum: number): void {
  if (Number(value) > maximum) throw new OrderInputError(`${key}: at most ${maximum}`);
}

export function parseItemChange(body: ItemChange): ItemChange {
  checkPercent("discountPercent", body.discountPercent, MAX_DISCOUNT_PERCENT);
  return body;
}

export const newQuantityBodySchema = {
  type: "object", additionalProperties: false, required: ["quantity"], properties: { quantity: QUANTITY },
} as const;

export const changeQuantityBodySchema = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    quantity: QUANTITY,
    purchasePrice: { type: ["string", "null"], pattern: COST_PATTERN },
    printCost: { type: "string", pattern: COST_PATTERN },
    otherCost: { type: "string", pattern: CENTS_PATTERN },
    markupPercent: { type: ["string", "null"], pattern: PERCENT_PATTERN },
    netPrice: { type: ["string", "null"], pattern: CENTS_PATTERN },
  },
} as const;

// Those to change; the rest stay as they are
export interface QuantityChange {
  // The purchase price is taken from the price list for it anew; one the user typed stays
  quantity?: number;
  // null: the typed one goes, and the price kept of the price list holds again
  purchasePrice?: string | null;
  printCost?: string;
  otherCost?: string;
  // One of the two, the other is computed from then on; null: neither
  markupPercent?: string | null;
  netPrice?: string | null;
}

export function parseQuantityChange(body: QuantityChange): QuantityChange {
  const { markupPercent, netPrice } = body;
  if (markupPercent != null && netPrice != null) throw new OrderInputError("give markupPercent or netPrice: the other is computed from it");
  checkPercent("markupPercent", markupPercent, MAX_MARKUP_PERCENT);
  if (markupPercent != null) return { ...body, netPrice: null };
  return netPrice != null ? { ...body, markupPercent: null } : body;
}
