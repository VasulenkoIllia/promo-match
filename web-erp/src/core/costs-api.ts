// The «Витрати» page's API (src/costs/routes.ts, docs/integrations.md, «Витрати AI»), the admin's alone. Each amount is
// what the client pays (the list price with the owner's markup) as a decimal string in USD; the list price, the markup
// and the units never come here. The shapes are copied from src/costs/store.ts rather than imported.
import { ApiError, call } from "./api";

const COSTS_TIMEOUT_MS = 15_000;

export type AiAction = "search_reading" | "search_vectors" | "search_feature_check" | "catalog_vectors"
  | "competitor_translation" | "competitor_vectors";
export type AiProvider = "claude" | "gemini" | "voyage";

export interface CostAction {
  action: AiAction;
  provider: AiProvider;
  count: number;
  usd: string;
}

export interface CostEntry {
  id: number;
  // ISO time
  at: string;
  action: AiAction;
  provider: AiProvider;
  usd: string;
}

// Of all time, USD with cents; one of dueUsd and overpaidUsd is "0.00"
export interface CostAccount {
  totalUsd: string;
  paidUsd: string;
  dueUsd: string;
  overpaidUsd: string;
}

// The month's by the payments, the oldest months paid first
export type MonthStatus = { kind: "paid" } | { kind: "partial"; leftUsd: string } | { kind: "unpaid" };

export interface CostPayment {
  id: number;
  // "2026-12-11", a calendar day
  paidOn: string;
  usd: string;
}

export interface AiCosts {
  // "2026-12": the month of Kyiv the amounts are of
  month: string;
  totalUsd: string;
  actions: CostAction[];
  // The latest first
  entries: CostEntry[];
  // false: the period has more actions than the entries hold; the sums still cover all of it
  isComplete: boolean;
  account: CostAccount;
  // null: the month has nothing to pay
  monthStatus: MonthStatus | null;
  // The latest first; account.paidUsd covers more of them if there are
  payments: CostPayment[];
}

// Every field of CostAccount, which the Record demands: one added there and left out here would go unchecked
const ACCOUNT_FIELDS = Object.keys({
  totalUsd: true, paidUsd: true, dueUsd: true, overpaidUsd: true,
} satisfies Record<keyof CostAccount, true>);

function isAccount(value: unknown): value is CostAccount {
  return typeof value === "object" && value !== null
    && ACCOUNT_FIELDS.every((field) => typeof (value as Record<string, unknown>)[field] === "string");
}

// month: "2026-12", a month of Kyiv (core/costs-text.ts, costMonths)
export async function fetchAiCosts(month: string, signal: AbortSignal): Promise<AiCosts> {
  const query = new URLSearchParams({ month });
  const costs = await call<AiCosts>(`/api/admin/ai-costs?${query.toString()}`, {}, COSTS_TIMEOUT_MS,
    ["actions", "entries", "payments"], signal);
  // The page tells its answer by the month and formats the amounts as decimal strings: anything else is not its server
  if (typeof costs.month !== "string" || typeof costs.totalUsd !== "string" || !isAccount(costs.account)) {
    throw new ApiError({ kind: "bad-answer" });
  }
  return costs;
}
