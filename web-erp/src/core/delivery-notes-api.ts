// The delivery notes of an order, stage 10 (src/delivery-notes/routes.ts, docs/integrations.md, «Накладні»): the shapes
// copied from src/delivery-notes/store.ts and content.ts rather than imported. No price comes with them.
import { call, callForFile, JSON_HEADERS } from "./api";
import type { ProductDetails } from "./confirmations-api";
import type { Missing } from "./offers-api";

const TIMEOUT_MS = 20_000;
const PDF_TIMEOUT_MS = 60_000;

export interface DeliveryNoteHead {
  id: number;
  number: string;
  issuedOn: string;
  confirmationNumber: string;
  // A newer one holds in its place
  isReplaced: boolean;
}

export interface OrderDeliveryNotes {
  // The newest first
  deliveryNotes: DeliveryNoteHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
  // A confirmation of what is approved now is given, so the next one can be
  isReady: boolean;
}

export interface ListedProduct extends ProductDetails {
  title: string;
  quantity: number;
}

// The next delivery note of an order, as it would go out now
export interface DeliveryNoteDraft {
  orderId: number;
  // The approval as this draft has seen it, given back with the delivery note
  version: string;
  issuedOn: string;
  confirmationNumber: string;
  // A line each
  client: string[];
  // The offer has no street or no city of the client, so the note has no address of theirs either
  isAddressMissing: boolean;
  products: ListedProduct[];
  // null: the client's own
  deliveryAddress: string | null;
  manager: string | null;
  missing: Missing[];
  // The number of the one that holds now; null: this is the first
  replaces: string | null;
  // The number of the invoice given already, which goes on naming the note it was made of; null: none
  invoice: string | null;
}

export interface DeliveryNoteTerms {
  deliveryAddress: string | null;
  version: string;
}

const orderUrl = (orderId: number) => `/api/orders/${orderId}`;
const post = (terms: DeliveryNoteTerms): RequestInit => ({ method: "POST", headers: JSON_HEADERS, body: JSON.stringify(terms) });

export const fetchDeliveryNotes = (orderId: number, signal: AbortSignal) =>
  call<OrderDeliveryNotes>(`${orderUrl(orderId)}/delivery-notes`, {}, TIMEOUT_MS, ["deliveryNotes"], signal);

export const fetchDeliveryNoteDraft = (orderId: number, signal: AbortSignal) =>
  call<DeliveryNoteDraft>(`${orderUrl(orderId)}/delivery-note`, {}, TIMEOUT_MS, ["products", "missing", "client"], signal);

export const previewDeliveryNote = (orderId: number, terms: DeliveryNoteTerms) =>
  callForFile(`${orderUrl(orderId)}/delivery-note/preview`, post(terms), PDF_TIMEOUT_MS);

export const giveDeliveryNote = (orderId: number, terms: DeliveryNoteTerms) =>
  call<{ deliveryNote: DeliveryNoteHead }>(`${orderUrl(orderId)}/delivery-notes`, post(terms), PDF_TIMEOUT_MS, []);

export const deliveryNotePdfUrl = (deliveryNoteId: number): string => `/api/delivery-notes/${deliveryNoteId}/pdf`;
