// The client's account of the AI costs (owner's decision 2026-12-11, docs/decisions.md): all the payments together pay
// the months from the oldest on, the current month too, and what is over them is the overpayment, which pays the costs
// to come. Amounts are whole cents: a month is billed as its sum with the markup rounded to the cent, half up, as
// Postgres round() does (src/costs/store.ts), the way the owner invoices it. Pure.

export interface MonthCents {
  // "2026-12", a month of Kyiv
  month: string;
  cents: number;
}

export type MonthPayment = { kind: "paid" } | { kind: "partial"; leftCents: number } | { kind: "unpaid" };

export interface Account {
  totalCents: number;
  paidCents: number;
  // One of the two is 0
  dueCents: number;
  overpaidCents: number;
  // The months with something to pay, by "YYYY-MM"; a month of 0 cents has no state
  months: Map<string, MonthPayment>;
}

export function settle(months: readonly MonthCents[], paidCents: number): Account {
  const states = new Map<string, MonthPayment>();
  let totalCents = 0;
  let leftCents = paidCents;
  for (const { month, cents } of [...months].sort((a, b) => a.month.localeCompare(b.month))) {
    totalCents += cents;
    if (cents <= 0) continue;
    if (leftCents >= cents) {
      states.set(month, { kind: "paid" });
      leftCents -= cents;
    } else if (leftCents > 0) {
      states.set(month, { kind: "partial", leftCents: cents - leftCents });
      leftCents = 0;
    } else {
      states.set(month, { kind: "unpaid" });
    }
  }
  return {
    totalCents, paidCents, dueCents: Math.max(totalCents - paidCents, 0), overpaidCents: Math.max(paidCents - totalCents, 0),
    months: states,
  };
}

// 2050 → "20.50"
export function centsToUsd(cents: number): string {
  // Below 0 or not whole would print as "0.-50" or "NaN.NaN", and the page would show it as an amount
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error(`cents must be a whole amount not below 0, got ${cents}`);
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

// The client's view of the account (GET /api/admin/ai-costs): USD with cents, "80.00"; one of dueUsd and overpaidUsd is
// "0.00". Each field is named here, so nothing else of the account reaches the browser
export interface ClientAccount {
  // Every month's sum rounded to the cent, the current month's too
  totalUsd: string;
  paidUsd: string;
  dueUsd: string;
  overpaidUsd: string;
}

export type ClientMonthStatus = { kind: "paid" } | { kind: "partial"; leftUsd: string } | { kind: "unpaid" };

export function clientAccount(account: Account): ClientAccount {
  return {
    totalUsd: centsToUsd(account.totalCents), paidUsd: centsToUsd(account.paidCents), dueUsd: centsToUsd(account.dueCents),
    overpaidUsd: centsToUsd(account.overpaidCents),
  };
}

// undefined: the month has nothing to pay
export function clientMonthStatus(status: MonthPayment | undefined): ClientMonthStatus | null {
  if (!status) return null;
  switch (status.kind) {
    case "paid":
      return { kind: "paid" };
    case "partial":
      return { kind: "partial", leftUsd: centsToUsd(status.leftCents) };
    case "unpaid":
      return { kind: "unpaid" };
    default:
      return status satisfies never;
  }
}
