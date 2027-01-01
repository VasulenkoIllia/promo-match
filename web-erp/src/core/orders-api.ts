// The orders of the clients, stage 10 (src/orders/routes.ts, docs/integrations.md, «Замовлення»): the shapes copied from
// src/orders/card.ts, store.ts and request.ts rather than imported. Money and percents are text both ways, and every sum is
// the server's. What is looked for may be a client's name: it goes in a body, never in an address.
import { call, JSON_HEADERS } from "./api";
import type { CatalogPhoto } from "./catalog-api";
import type { ClientEntry } from "./clients-api";
import type { InvoiceKind, PaymentState } from "./invoices-api";

const ORDERS_TIMEOUT_MS = 20_000;
const PATH = "/api/orders";

export const ORDER_STATUSES = ["open", "done", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderQuantity {
  id: number;
  quantity: number;
  // The supplier's price list for this quantity when it was read; null: the product has no supplier
  list: {
    price: { amount: string; currency: string } | null;
    // It starts at so many pieces, more than the quantity
    minimum: number | null;
    readAt: string;
  } | null;
  // Per piece, in EUR; null: not known
  purchasePrice: string | null;
  isPurchaseTyped: boolean;
  // Per piece, and of the whole quantity
  printCost: string;
  otherCost: string;
  unitCost: string | null;
  runCost: string | null;
  // Which of the two below the user set, the other is computed; null: neither
  pricedBy: "markup" | "net" | null;
  markupPercent: string | null;
  netPrice: string | null;
  // As the client's document prints it: net for an organisation, with VAT for a person
  unitPrice: string | null;
  subtotal: string | null;
  discountAmount: string | null;
  total: string | null;
}

export interface OrderItem {
  id: number;
  ownProductId: number | null;
  modelId: number | null;
  name: string;
  code: string | null;
  supplierName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  photo: CatalogPhoto | null;
  discountPercent: string;
  // Ascending, at least one
  quantities: OrderQuantity[];
}

export type NoSum = "no-items" | "several-quantities" | "no-price";
export type OrderSum = { sum: { net: string; vat: string; gross: string }; noSum: null } | { sum: null; noSum: NoSum };

interface OrderHead {
  // The order's number too
  id: number;
  status: OrderStatus;
  createdAt: string;
  client: ClientEntry;
}

export type OrderCard = OrderHead & OrderSum & {
  vatPercent: string;
  updatedAt: string;
  items: OrderItem[];
};

export type OrderSummary = OrderHead & OrderSum & {
  // The first few, by name
  products: string[];
  productsTotal: number;
  // The numbers of the offer approved and of the documents made of it that hold; null: none
  approvedOffer: string | null;
  // Of what is approved, where the order has no sum for its several quantities; null: it has one, or nothing is approved
  approvedSum: { net: string; vat: string; gross: string } | null;
  confirmation: string | null;
  deliveryNote: string | null;
  // The one before the delivery first, then the one after it, whichever are given
  invoices: { number: string; kind: InvoiceKind; state: PaymentState; isOverdue: boolean }[];
};

export interface OrdersPage {
  total: number;
  page: number;
  pageSize: number;
  items: OrderSummary[];
}

export interface OrdersQuery {
  text?: string;
  status?: OrderStatus;
  page?: number;
}

export interface OrderChange {
  clientId?: number;
  status?: OrderStatus;
}

// A product of ours, a supplier's variant by its SKU, or ours with the variant it is bought as
export interface NewOrderItem {
  ownProductId?: number;
  modelId?: number;
  sku?: string;
  quantities: number[];
}

// Those to change; null clears one that may be empty
export interface QuantityChange {
  quantity?: number;
  purchasePrice?: string | null;
  printCost?: string;
  otherCost?: string;
  markupPercent?: string | null;
  netPrice?: string | null;
}

function send(method: "POST" | "PATCH" | "DELETE", url: string, body?: object): Promise<OrderCard> {
  const init = body ? { method, headers: JSON_HEADERS, body: JSON.stringify(body) } : { method };
  return call<OrderCard>(`${PATH}${url}`, init, ORDERS_TIMEOUT_MS, ["items"]);
}

export function fetchOrdersPage(query: OrdersQuery, signal: AbortSignal): Promise<OrdersPage> {
  return call<OrdersPage>(`${PATH}/page`, {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify(query),
  }, ORDERS_TIMEOUT_MS, ["items"], signal);
}

export function fetchOrder(id: number, signal: AbortSignal): Promise<OrderCard> {
  return call<OrderCard>(`${PATH}/${id}`, {}, ORDERS_TIMEOUT_MS, ["items"], signal);
}

const itemUrl = (orderId: number, itemId: number) => `/${orderId}/items/${itemId}`;
const quantityUrl = (orderId: number, itemId: number, quantityId: number) => `${itemUrl(orderId, itemId)}/quantities/${quantityId}`;

export const createOrder = (clientId: number) => send("POST", "", { clientId });
export const changeOrder = (id: number, change: OrderChange) => send("PATCH", `/${id}`, change);
export const addOrderItem = (id: number, item: NewOrderItem) => send("POST", `/${id}/items`, item);
export const changeOrderItem = (id: number, itemId: number, discountPercent: string) =>
  send("PATCH", itemUrl(id, itemId), { discountPercent });
export const removeOrderItem = (id: number, itemId: number) => send("DELETE", itemUrl(id, itemId));
export const addOrderQuantity = (id: number, itemId: number, quantity: number) =>
  send("POST", `${itemUrl(id, itemId)}/quantities`, { quantity });
export const changeOrderQuantity = (id: number, itemId: number, quantityId: number, change: QuantityChange) =>
  send("PATCH", quantityUrl(id, itemId, quantityId), change);
export const takeOrderListPrice = (id: number, itemId: number, quantityId: number) =>
  send("POST", `${quantityUrl(id, itemId, quantityId)}/list-price`);
export const removeOrderQuantity = (id: number, itemId: number, quantityId: number) =>
  send("DELETE", quantityUrl(id, itemId, quantityId));
