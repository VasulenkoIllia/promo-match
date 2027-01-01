// What the fields of an invoice and of a payment take, and the words of the errors of their calls. Pure.
import type { StatusIcon, StatusTone } from "@/lib/statuses";
import type { ApiFailure } from "./api";
import { wholeIn } from "./catalog-query";
import { FIRST_PAYMENT_DAY, type InvoiceHead, MAX_DELIVERY_DAYS, MAX_PAYMENT_DAYS, MAX_PREPAYMENT_PERCENT, type PaymentState } from "./invoices-api";
import { MAX_VALID_DAYS } from "./offers-api";
import { failureReason } from "./offers-text";
import { CENT_DECIMALS, typedDecimal } from "./orders-form";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";
import { dayText, type Words } from "./words";

const STATUSES = [400, 403, 404, 409, 429] as const;
const CONFLICTS = [
  "not-approved", "not-confirmed", "not-delivered", "invoiced", "prepaid", "prepayment-differs", "prepayment-exceeds", "missing", "changed",
] as const;
const PAYMENT_CONFLICTS = ["changed", "full"] as const;
const REMINDER_CONFLICTS = ["changed", "missing", "not-overdue"] as const;
const FIELDS = ["percent", "deliveredOn", "paymentDays", "amount", "paidOn"] as const;

const PAYMENT_BADGES: Record<PaymentState, { tone: StatusTone; icon?: StatusIcon }> = {
  nothing: { tone: "neutral", icon: "success" }, unpaid: { tone: "neutral", icon: "pending" }, partly: { tone: "warning" }, paid: { tone: "success" }, overpaid: { tone: "info" },
};

// What the badge of an invoice says: overdue before how much of it is paid, which stands under it
export const invoiceBadge = ({ t }: Words, { state, isOverdue }: Pick<InvoiceHead, "state" | "isOverdue">): { id: string; label: string; tone: StatusTone; icon?: StatusIcon } =>
  (isOverdue ? { id: "overdue", label: t("invoices.states.overdue"), tone: "destructive" } : { id: state, label: t(`invoices.states.${state}`), ...PAYMENT_BADGES[state] });

function errorOf(error: unknown, ownOf: (status: number | null, reason: string) => ErrorText | null): ErrorText {
  return errorTextFor(error, (failure: ApiFailure) => {
    const { status, reason } = failureReason(failure);
    const own = ownOf(status, reason);
    if (own) return own;
    if (status === 400 && isOneOf(FIELDS, reason)) return { message: ({ t }) => t(`invoices.invalid.${reason}`, { max: reason === "percent" ? MAX_PREPAYMENT_PERCENT : MAX_PAYMENT_DAYS }), detail: null };
    return statusErrorText(failure, (code) => (isOneOf(STATUSES, code) ? ({ t }) => t(`invoices.errors.${code}`) : defaultStatusText(code)));
  });
}

export const invoiceErrorOf = (error: unknown): ErrorText =>
  errorOf(error, (status, reason) => (status === 409 && isOneOf(CONFLICTS, reason) ? { message: ({ t }) => t(`invoices.conflicts.${reason}`), detail: null } : null));

export const reminderErrorOf = (error: unknown): ErrorText =>
  errorOf(error, (status, reason) => (status === 409 && isOneOf(REMINDER_CONFLICTS, reason) ? { message: ({ t }) => t(`invoices.reminders.${reason}`), detail: null } : null));

export const paymentErrorOf = (error: unknown): ErrorText =>
  errorOf(error, (status, reason) => {
    // An invoice is never removed: it is the payment that is gone
    if (status === 404) return { message: ({ t }) => t("invoices.payments.gone"), detail: null };
    return status === 409 && isOneOf(PAYMENT_CONFLICTS, reason) ? { message: ({ t }) => t(`invoices.payments.${reason}`), detail: null } : null;
  });

// null: not a percent of the sum the client may be asked for before the delivery
export const typedPercent = (text: string): number | null => wholeIn(text.trim(), 1, MAX_PREPAYMENT_PERCENT);

// null: not a number of days an invoice may wait for its payment
export const typedPaymentDays = (text: string): number | null => wholeIn(text.trim(), 0, MAX_PAYMENT_DAYS);

const DAY_MS = 86_400_000;
const shifted = (day: string, days: number) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

// The days, YYYY-MM-DD, an invoice of this day may name as those of the delivery
export const deliveryDays = (issuedOn: string) => ({ min: shifted(issuedOn, -MAX_DELIVERY_DAYS), max: shifted(issuedOn, MAX_DELIVERY_DAYS) });

// The same of an offer of this day, as its last day
export const validUntilDays = (issuedOn: string) => ({ min: issuedOn, max: shifted(issuedOn, MAX_VALID_DAYS) });

// As a date field gives them: "" for none or an unfinished one
export const isDayWithin = (day: string, { min, max }: { min: string; max: string }): boolean => day >= min && day <= max;

const DOCUMENT_TIME_ZONE = "Europe/Berlin";

// Today by the clock the server takes the days of the documents by (src/documents/days.ts), not by the user's own. Asked
// for anew with each payment: an order left open overnight is on screen with yesterday's
export const documentDay = (now = new Date()): string => new Intl.DateTimeFormat("sv-SE", { timeZone: DOCUMENT_TIME_ZONE }).format(now);

export const paymentDayRange = (today: string) => ({ min: FIRST_PAYMENT_DAY, max: today });

// null: not a sum that can be paid, nothing among them
export function typedAmount(text: string): string | null {
  const amount = typedDecimal(text, CENT_DECIMALS) ?? null;
  return amount !== null && /[1-9]/.test(amount) ? amount : null;
}

export const isNothing = (sum: string): boolean => Number(sum) === 0;

// As the document has it: the first one, then «Mahnung 1» and so on
export const reminderName = ({ t }: Words, level: number): string => (level === 1 ? t("invoices.reminders.first") : t("invoices.reminders.next", { number: level - 1 }));

// When an invoice was given and when it is to be paid, and what it is of
export function invoiceNote(words: Words, invoice: InvoiceHead): string {
  const { t } = words;
  const { kind, issuedOn, dueOn, confirmationNumber, deliveryNoteNumber, percent, prepaymentNumber, gross } = invoice;
  const days = { issued: dayText(words, issuedOn), due: dayText(words, dueOn) };
  if (kind === "prepayment") return t("invoices.list.dates.prepayment", { ...days, percent: percent ?? "", confirmation: confirmationNumber });
  const note = deliveryNoteNumber ?? "";
  if (kind === "delivery") return t("invoices.list.dates.delivery", { ...days, note });
  return t(isNothing(gross) ? "invoices.list.dates.finalNothing" : "invoices.list.dates.final", { ...days, note, prepayment: prepaymentNumber ?? "" });
}
