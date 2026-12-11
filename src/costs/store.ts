// Reads of the ledger of AI costs (src/costs/ledger.ts): the client's view for the «Витрати» page, list_usd × markup
// and nothing it is made of, and the owner's report with the list prices, the markup and the units (src/costs/report.ts).
// Both carry the account of all time: the months' sums against the client's payments (src/costs/balance.ts).
// A period is calendar days in the time zone given (Kyiv's, src/costs/routes.ts and report.ts), so the page and the
// report agree on a month. Each read is one REPEATABLE READ, READ ONLY transaction: its sums and rows are of one moment.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  type Account, clientAccount, type ClientAccount, clientMonthStatus, type ClientMonthStatus, settle,
} from "./balance.js";
import type { AiAction, AiProvider } from "./ledger.js";

// The page's latest actions of a period; the sums cover the whole period
export const MAX_ENTRIES = 500;
// The page's latest payments; the account covers all of them. A payment a month makes this decades
export const MAX_PAYMENTS = 120;
// USD places of every amount: a photo's vector with the markup is some $0.0004, and a sum at the same places adds up
const USD_PLACES = 6;

// Amounts as decimal strings (numeric in the database), trailing zeros cut: "0.00036", "1.25"
export interface ClientCostAction {
  action: AiAction;
  provider: AiProvider;
  count: number;
  usd: string;
}

export interface ClientCostEntry {
  id: number;
  at: Date;
  action: AiAction;
  provider: AiProvider;
  usd: string;
}

export interface ClientPayment {
  id: number;
  // "2026-12-11", a calendar day
  paidOn: string;
  usd: string;
}

export interface ClientCosts {
  // "2026-12", the month in the time zone of the reads
  month: string;
  totalUsd: string;
  actions: ClientCostAction[];
  // The latest first, up to MAX_ENTRIES
  entries: ClientCostEntry[];
  // false: the period has more actions than entries
  isComplete: boolean;
  // Of all time, not of the month
  account: ClientAccount;
  // The month's by the payments, the oldest months paid first; null: the month has nothing to pay
  monthStatus: ClientMonthStatus | null;
  // The latest first, up to MAX_PAYMENTS
  payments: ClientPayment[];
}

export interface CostsService {
  // month: "YYYY-MM"
  clientCosts(month: string): Promise<ClientCosts>;
}

interface Period {
  // Calendar days, [fromDay, toDay)
  fromDay: string;
  toDay: string;
  from: Date;
  to: Date;
}

// fromDay unset: this month; toDay unset: a month after fromDay
async function readPeriod(tx: Prisma.TransactionClient, timeZone: string, fromDay?: string, toDay?: string): Promise<Period> {
  const [period] = await tx.$queryRaw<Period[]>`
    WITH days AS (
      SELECT coalesce(${fromDay ?? null}::date, date_trunc('month', now() AT TIME ZONE ${timeZone})::date) AS from_day
    ), bounds AS (
      SELECT from_day, coalesce(${toDay ?? null}::date, (from_day + interval '1 month')::date) AS to_day FROM days
    )
    SELECT from_day::text AS "fromDay", to_day::text AS "toDay", from_day::timestamp AT TIME ZONE ${timeZone} AS "from",
      to_day::timestamp AT TIME ZONE ${timeZone} AS "to"
    FROM bounds`;
  if (!period) throw new Error("the period was not read");
  return period;
}

function readOnly<T>(db: PrismaClient, read: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
    return read(tx);
  });
}

// Each month's sum with the markup rounded to the cent (round() is half away from zero, and the sums are not below 0),
// against all the payments. Reads the whole ledger: some rows a search, fine while it is not millions of rows
async function readAccount(tx: Prisma.TransactionClient, timeZone: string): Promise<Account> {
  const months = await tx.$queryRaw<{ month: string; cents: bigint }[]>`
    SELECT to_char(date_trunc('month', created_at AT TIME ZONE ${timeZone}), 'YYYY-MM') AS month,
      (round(sum(list_usd * markup), 2) * 100)::int8 AS cents
    FROM ai_cost GROUP BY 1 ORDER BY 1`;
  const [paid] = await tx.$queryRaw<{ cents: bigint }[]>`
    SELECT (coalesce(sum(usd), 0) * 100)::int8 AS cents FROM ai_cost_payment`;
  return settle(months.map(({ month, cents }) => ({ month, cents: Number(cents) })), Number(paid?.cents ?? 0n));
}

// The latest first; limit unset: all of them
function readPayments(tx: Prisma.TransactionClient, limit?: number): Promise<ClientPayment[]> {
  return tx.$queryRaw<ClientPayment[]>`
    SELECT id, paid_on::text AS "paidOn", usd::text AS usd FROM ai_cost_payment ORDER BY paid_on DESC, id DESC
    LIMIT ${limit ?? null}::int`;
}

export function readClientCosts(db: PrismaClient, timeZone: string, month: string): Promise<ClientCosts> {
  return readOnly(db, async (tx) => {
    const { from, to } = await readPeriod(tx, timeZone, `${month}-01`);
    const [total] = await tx.$queryRaw<{ usd: string }[]>`
      SELECT trim_scale(round(coalesce(sum(list_usd * markup), 0), ${USD_PLACES}::int))::text AS usd
      FROM ai_cost WHERE created_at >= ${from} AND created_at < ${to}`;
    const actions = await tx.$queryRaw<ClientCostAction[]>`
      SELECT action::text AS action, provider::text AS provider, count(*)::int AS count,
        trim_scale(round(sum(list_usd * markup), ${USD_PLACES}::int))::text AS usd
      FROM ai_cost WHERE created_at >= ${from} AND created_at < ${to}
      GROUP BY action, provider ORDER BY sum(list_usd * markup) DESC, action, provider`;
    const entries = await tx.$queryRaw<ClientCostEntry[]>`
      SELECT id, created_at AS at, action::text AS action, provider::text AS provider,
        trim_scale(round(list_usd * markup, ${USD_PLACES}::int))::text AS usd
      FROM ai_cost WHERE created_at >= ${from} AND created_at < ${to}
      ORDER BY created_at DESC, id DESC LIMIT ${MAX_ENTRIES + 1}`;
    const account = await readAccount(tx, timeZone);
    return {
      month, totalUsd: total?.usd ?? "0", actions, entries: entries.slice(0, MAX_ENTRIES), isComplete: entries.length <= MAX_ENTRIES,
      account: clientAccount(account), monthStatus: clientMonthStatus(account.months.get(month)),
      payments: await readPayments(tx, MAX_PAYMENTS),
    };
  });
}

export function createCostsService(db: PrismaClient, timeZone: string): CostsService {
  return { clientCosts: (month) => readClientCosts(db, timeZone, month) };
}

// The owner's report: per action, provider and model, the units, the list price and what the client sees. Sums of
// integers come as text: a bigint would not fit a JSON number.
export interface OwnerCostLine {
  action: AiAction;
  provider: AiProvider;
  model: string;
  count: number;
  inputTokens: string;
  outputTokens: string;
  photos: string;
  textChars: string;
  listUsd: string;
  clientUsd: string;
  // The markups the period's rows were written with
  minMarkup: string;
  maxMarkup: string;
}

export interface OwnerCostReport {
  // The period in the time zone of the report, [fromDay, toDay)
  fromDay: string;
  toDay: string;
  lines: OwnerCostLine[];
  listUsd: string;
  clientUsd: string;
  // Of all time, not of the period
  account: Account;
}

// fromDay, toDay: calendar days (YYYY-MM-DD) in timeZone; fromDay unset, this month; toDay unset, a month after fromDay
export function readOwnerReport(db: PrismaClient, timeZone: string, fromDay?: string, toDay?: string): Promise<OwnerCostReport> {
  return readOnly(db, async (tx) => {
    const period = await readPeriod(tx, timeZone, fromDay, toDay);
    const lines = await tx.$queryRaw<OwnerCostLine[]>`
      SELECT action::text AS action, provider::text AS provider, model, count(*)::int AS count,
        sum(input_tokens)::text AS "inputTokens", sum(output_tokens)::text AS "outputTokens", sum(photos)::text AS photos,
        sum(text_chars)::text AS "textChars", trim_scale(round(sum(list_usd), ${USD_PLACES}::int))::text AS "listUsd",
        trim_scale(round(sum(list_usd * markup), ${USD_PLACES}::int))::text AS "clientUsd",
        trim_scale(min(markup))::text AS "minMarkup", trim_scale(max(markup))::text AS "maxMarkup"
      FROM ai_cost WHERE created_at >= ${period.from} AND created_at < ${period.to}
      GROUP BY action, provider, model ORDER BY action, provider, model`;
    const [totals] = await tx.$queryRaw<{ listUsd: string; clientUsd: string }[]>`
      SELECT trim_scale(round(coalesce(sum(list_usd), 0), ${USD_PLACES}::int))::text AS "listUsd",
        trim_scale(round(coalesce(sum(list_usd * markup), 0), ${USD_PLACES}::int))::text AS "clientUsd"
      FROM ai_cost WHERE created_at >= ${period.from} AND created_at < ${period.to}`;
    return {
      fromDay: period.fromDay, toDay: period.toDay, lines, listUsd: totals?.listUsd ?? "0", clientUsd: totals?.clientUsd ?? "0",
      account: await readAccount(tx, timeZone),
    };
  });
}

// The owner's command on the payments (src/costs/payments.ts): every payment, the latest first, and the account, of one
// moment
export function readOwnerPayments(db: PrismaClient, timeZone: string): Promise<{ payments: ClientPayment[]; account: Account }> {
  return readOnly(db, async (tx) => ({ payments: await readPayments(tx), account: await readAccount(tx, timeZone) }));
}
