// The invoice of an order and its payments, stage 10 (src/invoices/routes.ts, docs/integrations.md, «Рахунки й оплати»):
// the shapes copied from src/invoices/store.ts, payments.ts and content.ts rather than imported. Money is text both ways,
// and every sum is the server's.
import { call, callForFile, JSON_HEADERS } from "./api";
import type { ConfirmedProduct } from "./confirmations-api";
import type { Missing } from "./offers-api";

const TIMEOUT_MS = 20_000;
const PDF_TIMEOUT_MS = 60_000;
// The API's bounds
export const MAX_PAYMENT_DAYS = 365;
export const MAX_DELIVERY_DAYS = 365;
export const FIRST_PAYMENT_DAY = "2000-01-01";
export const MAX_PAYMENT_NOTE_CHARS = 500;

export type PaymentState = "unpaid" | "partly" | "paid" | "overpaid";

// EUR, the day as YYYY-MM-DD
export interface PaymentFields {
  amount: string;
  paidOn: string;
  // null: none
  note: string | null;
}

export interface Payment extends PaymentFields {
  id: number;
  // Given back with a change of it, which is refused once a colleague has changed it
  version: string;
}

export interface InvoiceHead {
  id: number;
  number: string;
  issuedOn: string;
  // The last day to pay it
  dueOn: string;
  deliveryNoteNumber: string;
  // What the client is to pay, with VAT
  gross: string;
  state: PaymentState;
  paid: string;
  // "0.00" where nothing is left, or nothing paid in excess
  left: string;
  overpaid: string;
  // By the day, the newest last
  payments: Payment[];
}

export interface OrderInvoices {
  // The newest first
  invoices: InvoiceHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
  // A delivery note of what is approved now is given and no invoice yet, so it can be
  isReady: boolean;
}

// The invoice of an order, as it would go out now
export interface InvoiceDraft {
  orderId: number;
  // The approval as this draft has seen it, given back with the invoice
  version: string;
  issuedOn: string;
  deliveryNoteNumber: string;
  // A line each
  client: string[];
  // The offer has no street or no city of the client
  isAddressMissing: boolean;
  isPerson: boolean;
  vatPercent: string;
  products: ConfirmedProduct[];
  sum: { net: string; vat: string; gross: string };
  deliveredOn: string;
  // From the day of the invoice; 0: at once
  paymentDays: number;
  manager: string | null;
  missing: Missing[];
}

export interface InvoiceTerms {
  deliveredOn: string;
  paymentDays: number;
  version: string;
}

const orderUrl = (orderId: number) => `/api/orders/${orderId}`;
const paymentsUrl = (invoiceId: number) => `/api/invoices/${invoiceId}/payments`;
const json = (method: "POST" | "PUT", body: object): RequestInit => ({ method, headers: JSON_HEADERS, body: JSON.stringify(body) });

export const fetchInvoices = (orderId: number, signal: AbortSignal) =>
  call<OrderInvoices>(`${orderUrl(orderId)}/invoices`, {}, TIMEOUT_MS, ["invoices"], signal);

export const fetchInvoiceDraft = (orderId: number, signal: AbortSignal) =>
  call<InvoiceDraft>(`${orderUrl(orderId)}/invoice`, {}, TIMEOUT_MS, ["products", "missing", "client"], signal);

export const previewInvoice = (orderId: number, terms: InvoiceTerms) =>
  callForFile(`${orderUrl(orderId)}/invoice/preview`, json("POST", terms), PDF_TIMEOUT_MS);

export const giveInvoice = (orderId: number, terms: InvoiceTerms) =>
  call<{ invoice: InvoiceHead }>(`${orderUrl(orderId)}/invoices`, json("POST", terms), PDF_TIMEOUT_MS, []);

export const invoicePdfUrl = (invoiceId: number): string => `/api/invoices/${invoiceId}/pdf`;

// paid: what was paid already as the person saw it when they began, so the same payment is never written twice. The three
// answer with the invoices of the order after the change
export const addPayment = (invoiceId: number, payment: PaymentFields, paid: string) =>
  call<OrderInvoices>(paymentsUrl(invoiceId), json("POST", { ...payment, paid }), TIMEOUT_MS, ["invoices"]);

export const changePayment = (invoiceId: number, { id, version }: Payment, payment: PaymentFields) =>
  call<OrderInvoices>(`${paymentsUrl(invoiceId)}/${id}`, json("PUT", { ...payment, version }), TIMEOUT_MS, ["invoices"]);

export const removePayment = (invoiceId: number, { id, version }: Payment) =>
  call<OrderInvoices>(`${paymentsUrl(invoiceId)}/${id}?${new URLSearchParams({ version }).toString()}`, { method: "DELETE" }, TIMEOUT_MS, ["invoices"]);
