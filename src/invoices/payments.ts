// What the client still has to pay of an invoice (docs/integrations.md, «Рахунки й оплати»): counted in Decimal from the
// payments written by hand, never stored. Pure.
import { Prisma } from "../generated/prisma/client.js";

type Decimal = Prisma.Decimal;

const CENT_PLACES = 2;

// nothing: it asks for nothing, as a final one after the whole sum was asked for before; not "paid", which nobody has done
export type PaymentState = "nothing" | "unpaid" | "partly" | "paid" | "overpaid";

// Money as text with a point, in EUR
export interface Balance {
  state: PaymentState;
  paid: string;
  // "0.00" once all is paid, and while nothing is paid in excess
  left: string;
  overpaid: string;
}

// The last day to pay it is past, and not all of it has come. day: today, YYYY-MM-DD
export const isOverdue = ({ state }: Pick<Balance, "state">, dueOn: Date, day: string): boolean =>
  (state === "unpaid" || state === "partly") && dueOn.toISOString().slice(0, 10) < day;

// gross: what the invoice asks for, with VAT
export function balanceOf(gross: Decimal, payments: Decimal[]): Balance {
  const paid = payments.reduce((left, right) => left.add(right), new Prisma.Decimal(0));
  const left = gross.sub(paid);
  const state = left.isNegative() ? "overpaid" : gross.isZero() ? "nothing" : left.isZero() ? "paid" : paid.isZero() ? "unpaid" : "partly";
  return {
    state, paid: paid.toFixed(CENT_PLACES), left: Prisma.Decimal.max(left, 0).toFixed(CENT_PLACES),
    overpaid: Prisma.Decimal.max(left.neg(), 0).toFixed(CENT_PLACES),
  };
}
