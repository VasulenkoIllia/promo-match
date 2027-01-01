// The offer approved and the confirmations of an order, stage 10 (src/confirmations/routes.ts, docs/integrations.md,
// «Підтвердження»): the shapes copied from src/confirmations/store.ts, content.ts and request.ts rather than imported.
// Money is text, and every sum is the server's.
import { call, callForFile, JSON_HEADERS } from "./api";

const TIMEOUT_MS = 20_000;
const PDF_TIMEOUT_MS = 60_000;
// The API's bounds
export const MAX_DELIVERY_TIME_CHARS = 200;
export const MAX_DELIVERY_ADDRESS_CHARS = 500;
export const MAX_DELIVERY_ADDRESS_LINES = 8;
export const MAX_COMMENT_CHARS = 1_000;

export interface ConfirmationHead {
  id: number;
  number: string;
  issuedOn: string;
  offerNumber: string;
  gross: string;
  // A newer one holds in its place
  isReplaced: boolean;
}

export interface OrderConfirmations {
  // null: no offer of the order is approved
  approved: { offerId: number; offerNumber: string; quantities: number[] } | null;
  // The newest first
  confirmations: ConfirmationHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
}

export interface OfferedPrice {
  quantity: number;
  unitPrice: string;
  total: string;
}

// What tells one colour or size of a product from another, in the offer's words
export interface ProductDetails {
  features: string | null;
  printNote: string | null;
}

// What the client may choose from
export interface OfferChoices {
  // The prices have VAT in them
  isPerson: boolean;
  // total of a price: after the discount
  products: (ProductDetails & { title: string; discountPercent: string; prices: OfferedPrice[] })[];
}

export interface DeliveryTerms {
  // null: not printed, each
  deliveryTime: string | null;
  deliveryAddress: string | null;
  comment: string | null;
}

export interface ConfirmedProduct extends OfferedPrice, ProductDetails {
  title: string;
  discountPercent: string;
  discountAmount: string;
}

// The next confirmation of an order, as it would go out now
export interface ConfirmationDraft extends DeliveryTerms {
  orderId: number;
  // The approval as this draft has seen it, given back with the confirmation
  version: string;
  issuedOn: string;
  offerNumber: string;
  // A line each
  client: string[];
  isPerson: boolean;
  vatPercent: string;
  products: ConfirmedProduct[];
  sum: { net: string; vat: string; gross: string };
  manager: string | null;
  missing: ("no-seller" | "no-manager")[];
  // The number of the one that holds now; null: this is the first
  replaces: string | null;
}

export interface ConfirmationTerms extends DeliveryTerms {
  version: string;
}

const orderUrl = (orderId: number) => `/api/orders/${orderId}`;
const json = (method: "POST" | "PUT", body: object): RequestInit => ({ method, headers: JSON_HEADERS, body: JSON.stringify(body) });

export const fetchOfferChoices = (offerId: number, signal: AbortSignal) =>
  call<OfferChoices>(`/api/offers/${offerId}/quantities`, {}, TIMEOUT_MS, ["products"], signal);

// quantities: one of each product of the offer, in its order
export const approveOffer = (orderId: number, offerId: number, quantities: number[]) =>
  call<OrderConfirmations>(`${orderUrl(orderId)}/approval`, json("PUT", { offerId, quantities }), TIMEOUT_MS, ["confirmations"]);

export const withdrawApproval = (orderId: number) =>
  call<OrderConfirmations>(`${orderUrl(orderId)}/approval`, { method: "DELETE" }, TIMEOUT_MS, ["confirmations"]);

export const fetchConfirmations = (orderId: number, signal: AbortSignal) =>
  call<OrderConfirmations>(`${orderUrl(orderId)}/confirmations`, {}, TIMEOUT_MS, ["confirmations"], signal);

export const fetchConfirmationDraft = (orderId: number, signal: AbortSignal) =>
  call<ConfirmationDraft>(`${orderUrl(orderId)}/confirmation`, {}, TIMEOUT_MS, ["products", "missing", "client"], signal);

export const previewConfirmation = (orderId: number, terms: ConfirmationTerms) =>
  callForFile(`${orderUrl(orderId)}/confirmation/preview`, json("POST", terms), PDF_TIMEOUT_MS);

export const giveConfirmation = (orderId: number, terms: ConfirmationTerms) =>
  call<{ confirmation: ConfirmationHead }>(`${orderUrl(orderId)}/confirmations`, json("POST", terms), PDF_TIMEOUT_MS, []);

export const confirmationPdfUrl = (confirmationId: number): string => `/api/confirmations/${confirmationId}/pdf`;
