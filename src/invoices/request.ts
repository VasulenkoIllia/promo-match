// The input of the invoices API (docs/integrations.md, «Рахунки й оплати»): the JSON schemas of src/invoices/routes.ts, then
// what they cannot check. Money comes as text, so no float is between the screen and the database.
import { DAY_PATTERN, dayAfter, isDay } from "../documents/days.js";
import { DocumentInputError } from "../documents/errors.js";
import { textSchema, versionSchema } from "../documents/request.js";

const MAX_ID = 2_147_483_647;
// As the migration client_document_settings bounds payment_days
const MAX_PAYMENT_DAYS = 365;
// Of the delivery, before today and after it: further is a year mistyped
const MAX_DELIVERY_DAYS = 365;
// A payment before it is a year mistyped too
const FIRST_PAYMENT_DAY = "2000-01-01";
// As the migration delivery_notes_invoices bounds them: numeric(14,2)
const AMOUNT_PATTERN = "^\\d{1,12}(\\.\\d{1,2})?$";
const MAX_NOTE_CHARS = 500;
const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;
const DAY = { type: "string", pattern: DAY_PATTERN } as const;

export const invoiceBodySchema = {
  type: "object", additionalProperties: false, required: ["deliveredOn", "paymentDays", "version"],
  properties: {
    deliveredOn: DAY,
    // null is let through to parseInvoice, which refuses it: Fastify would make it 0, to be paid at once
    paymentDays: { type: ["integer", "null"], minimum: 0, maximum: MAX_PAYMENT_DAYS },
    version: versionSchema,
  },
};

export interface InvoiceBody {
  deliveredOn: string;
  paymentDays: number | null;
  version: string;
}

// What the user may set before an invoice is given
export interface InvoiceTerms {
  // YYYY-MM-DD, «Lieferdatum»
  deliveredOn: string;
  // From the day of the invoice; 0: at once
  paymentDays: number;
}

function checkDeliveryDay(day: string, today: string): void {
  if (!isDay(day)) throw new DocumentInputError("deliveredOn: not a date");
  if (day < dayAfter(today, -MAX_DELIVERY_DAYS) || day > dayAfter(today, MAX_DELIVERY_DAYS)) {
    throw new DocumentInputError(`deliveredOn: at most ${MAX_DELIVERY_DAYS} days from today`);
  }
}

export function parseInvoice({ deliveredOn, paymentDays }: InvoiceBody, today: string): InvoiceTerms {
  checkDeliveryDay(deliveredOn, today);
  if (paymentDays === null) throw new DocumentInputError("paymentDays: give a number");
  return { deliveredOn, paymentDays };
}

// The whole sum, before the delivery
export const MAX_PERCENT = 100;

export const prepaymentBodySchema = {
  ...invoiceBodySchema, required: ["percent", ...invoiceBodySchema.required],
  properties: {
    ...invoiceBodySchema.properties,
    // null is refused by parsePrepayment, as that of paymentDays
    percent: { type: ["integer", "null"], minimum: 1, maximum: MAX_PERCENT },
    deliveredOn: { ...DAY, type: ["string", "null"] },
  },
};

export interface PrepaymentBody extends Omit<InvoiceBody, "deliveredOn"> {
  percent: number | null;
  deliveredOn: string | null;
}

// What the user may set before an invoice of a part of the sum, or of all of it, is given
export interface PrepaymentTerms {
  // Of the sum of the order, whole percents
  percent: number;
  // The day the goods are to come; null: not known yet, and the invoice names none
  deliveredOn: string | null;
  paymentDays: number;
}

export function parsePrepayment({ percent, deliveredOn, paymentDays }: PrepaymentBody, today: string): PrepaymentTerms {
  if (percent === null) throw new DocumentInputError("percent: give a number");
  if (deliveredOn !== null) checkDeliveryDay(deliveredOn, today);
  if (paymentDays === null) throw new DocumentInputError("paymentDays: give a number");
  return { percent, deliveredOn, paymentDays };
}

export const invoiceParamsSchema = { type: "object", required: ["invoiceId"], properties: { invoiceId: ID } } as const;

export interface InvoiceParams {
  invoiceId: number;
}

export const paymentParamsSchema = {
  type: "object", required: ["invoiceId", "paymentId"], properties: { invoiceId: ID, paymentId: ID },
} as const;

export interface PaymentParams extends InvoiceParams {
  paymentId: number;
}

const PAYMENT = { amount: { type: "string", pattern: AMOUNT_PATTERN }, paidOn: DAY, note: textSchema(MAX_NOTE_CHARS) };

// Of a payment written before: all of it, as the form has it; version: of the payment the user has seen
export const paymentBodySchema = {
  type: "object", additionalProperties: false, required: ["amount", "paidOn", "note", "version"], properties: { ...PAYMENT, version: versionSchema },
};

export const paymentVersionSchema = {
  type: "object", additionalProperties: false, required: ["version"], properties: { version: versionSchema },
};

export interface PaymentVersion {
  version: string;
}

// Of a new one; paid: what is paid already as the user has seen it, so the same payment is not written twice
export const newPaymentBodySchema = {
  type: "object", additionalProperties: false, required: ["amount", "paidOn", "note", "paid"],
  properties: { ...PAYMENT, paid: { type: "string", pattern: AMOUNT_PATTERN } },
};

export interface PaymentBody {
  // EUR
  amount: string;
  // YYYY-MM-DD
  paidOn: string;
  // null: none
  note: string | null;
}

export interface NewPaymentBody extends PaymentBody {
  paid: string;
}

export interface ChangedPaymentBody extends PaymentBody, PaymentVersion {}

export function parsePayment({ amount, paidOn, note }: PaymentBody, today: string): PaymentBody {
  if (!/[1-9]/.test(amount)) throw new DocumentInputError("amount: more than nothing");
  if (!isDay(paidOn) || paidOn < FIRST_PAYMENT_DAY) throw new DocumentInputError("paidOn: not a date");
  if (paidOn > today) throw new DocumentInputError("paidOn: in the future");
  return { amount, paidOn, note: note?.replaceAll(/\s+/g, " ").trim() || null };
}
