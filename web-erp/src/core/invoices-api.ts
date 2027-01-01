// The invoices of an order and their payments, stage 10 (src/invoices/routes.ts, docs/integrations.md, «Рахунки й оплати»):
// the shapes copied from src/invoices/store.ts, prepayment.ts, making.ts and payments.ts rather than imported. Money is text both ways,
// and every sum is the server's.
import { call, callForFile, JSON_HEADERS } from "./api";
import type { ConfirmedProduct } from "./confirmations-api";
import type { Missing } from "./offers-api";

const TIMEOUT_MS = 20_000;
const PDF_TIMEOUT_MS = 60_000;
// The API's bounds
export const MAX_PAYMENT_DAYS = 365;
// The whole sum, before the delivery
export const MAX_PREPAYMENT_PERCENT = 100;
export const MAX_DELIVERY_DAYS = 365;
export const FIRST_PAYMENT_DAY = "2000-01-01";
export const MAX_PAYMENT_NOTE_CHARS = 500;

// nothing: it asks for nothing, as a final one after the whole sum was asked for before
export type PaymentState = "nothing" | "unpaid" | "partly" | "paid" | "overpaid";

// delivery: after the delivery, of all of it; prepayment: before it, of a part or of the whole; final: after it, of what the
// prepayment left
export type InvoiceKind = "delivery" | "prepayment" | "final";

interface Sum {
  net: string;
  vat: string;
  gross: string;
}

interface Balance {
  state: PaymentState;
  paid: string;
  // "0.00" where nothing is left, or nothing paid in excess
  left: string;
  overpaid: string;
}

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

// One given of an invoice not paid in time
export interface ReminderHead {
  id: number;
  // 1: «Zahlungserinnerung», 2: «Mahnung 1» and so on
  level: number;
  number: string;
  issuedOn: string;
}

export interface InvoiceHead extends Balance {
  id: number;
  kind: InvoiceKind;
  number: string;
  issuedOn: string;
  // The last day to pay it
  dueOn: string;
  confirmationNumber: string;
  // null: it was given before the delivery
  deliveryNoteNumber: string | null;
  // Of the sum of the order; null: it was given after the delivery
  percent: number | null;
  // The number of the prepayment it takes off; null: none
  prepaymentNumber: string | null;
  // What the client is to pay of this one, with VAT
  gross: string;
  // By the day, the newest last
  payments: Payment[];
  // The last day to pay it is past and something is left, by the server's day
  isOverdue: boolean;
  // The first one first
  reminders: ReminderHead[];
  // The level of the one that can be given now; null: none can
  nextReminder: number | null;
}

export interface OrderInvoices {
  // The newest first: one after the delivery and one before it at the most
  invoices: InvoiceHead[];
  // The newest is not of what is approved now
  isOutdated: boolean;
  // A delivery note of what is approved now is given and no invoice after the delivery yet, so it can be
  isReady: boolean;
  // A confirmation of it is given and no invoice of any kind yet, so the one before the delivery can be
  isPrepaymentReady: boolean;
}

interface CommonDraft {
  orderId: number;
  // The approval as this draft has seen it, given back with the invoice
  version: string;
  issuedOn: string;
  // A line each
  client: string[];
  // The offer has no street or no city of the client
  isAddressMissing: boolean;
  isPerson: boolean;
  vatPercent: string;
  products: ConfirmedProduct[];
  // Of the whole order
  sum: Sum;
  // From the day of the invoice; 0: at once
  paymentDays: number;
  manager: string | null;
  missing: Missing[];
}

// The invoice after the delivery, as it would go out now
export interface InvoiceDraft extends CommonDraft {
  deliveryNoteNumber: string;
  deliveredOn: string;
  // What it takes off, and how that is paid so far; null: the client was asked for nothing before
  prepayment: (Balance & { number: string; percent: number; sum: Sum }) | null;
  // What is to be paid of it
  left: Sum;
}

export interface InvoiceTerms {
  deliveredOn: string;
  paymentDays: number;
  version: string;
}

// The invoice before the delivery, as it would go out now
export interface PrepaymentDraft extends CommonDraft {
  confirmationNumber: string;
  // Of the settings, to begin with
  percent: number;
  // What each percent of the sum comes to, from 1 to 100
  parts: Sum[];
}

// deliveredOn: when the goods are expected to go out
export interface PrepaymentTerms extends InvoiceTerms {
  percent: number;
}

// The reminder asked for and what is left of the invoice, both as the person sees them: refused once either is not so
export interface ReminderSeen {
  level: number;
  left: string;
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

export const fetchPrepaymentDraft = (orderId: number, signal: AbortSignal) =>
  call<PrepaymentDraft>(`${orderUrl(orderId)}/prepayment-invoice`, {}, TIMEOUT_MS, ["products", "missing", "client", "parts"], signal);

export const previewPrepayment = (orderId: number, terms: PrepaymentTerms) =>
  callForFile(`${orderUrl(orderId)}/prepayment-invoice/preview`, json("POST", terms), PDF_TIMEOUT_MS);

export const givePrepayment = (orderId: number, terms: PrepaymentTerms) =>
  call<{ invoice: InvoiceHead }>(`${orderUrl(orderId)}/prepayment-invoices`, json("POST", terms), PDF_TIMEOUT_MS, []);

export const invoicePdfUrl = (invoiceId: number): string => `/api/invoices/${invoiceId}/pdf`;

// Of an invoice not paid in time, «Нагадування про оплату»; answers with the invoices of the order after it
export const previewReminder = (invoiceId: number, seen: ReminderSeen) =>
  callForFile(`/api/invoices/${invoiceId}/reminder/preview`, json("POST", seen), PDF_TIMEOUT_MS);

export const giveReminder = (invoiceId: number, seen: ReminderSeen) =>
  call<OrderInvoices>(`/api/invoices/${invoiceId}/reminders`, json("POST", seen), PDF_TIMEOUT_MS, ["invoices"]);

export const reminderPdfUrl = (reminderId: number): string => `/api/reminders/${reminderId}/pdf`;

// paid: what was paid already as the person saw it when they began, so the same payment is never written twice. The three
// answer with the invoices of the order after the change
export const addPayment = (invoiceId: number, payment: PaymentFields, paid: string) =>
  call<OrderInvoices>(paymentsUrl(invoiceId), json("POST", { ...payment, paid }), TIMEOUT_MS, ["invoices"]);

export const changePayment = (invoiceId: number, { id, version }: Payment, payment: PaymentFields) =>
  call<OrderInvoices>(`${paymentsUrl(invoiceId)}/${id}`, json("PUT", { ...payment, version }), TIMEOUT_MS, ["invoices"]);

export const removePayment = (invoiceId: number, { id, version }: Payment) =>
  call<OrderInvoices>(`${paymentsUrl(invoiceId)}/${id}?${new URLSearchParams({ version }).toString()}`, { method: "DELETE" }, TIMEOUT_MS, ["invoices"]);
