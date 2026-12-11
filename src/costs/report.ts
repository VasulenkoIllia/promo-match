// The owner's report of AI costs for a period (owner's decision 2026-12-01): per action, provider and model, the units,
// the amount at list prices, what the client's «Витрати» page shows for it (× the markup of each row) and the
// difference; then the client's account of all time and the state of each month of the period by the payments (owner's
// decision 2026-12-11, src/costs/balance.ts). Reads only, in a read-only transaction; the server's terminal is the only
// place it shows:
//   pnpm run costs:report [--from YYYY-MM-DD] [--to YYYY-MM-DD]
// The days are Kyiv's (SCHEDULE_TIME_ZONE); without --from, this month; without --to, a month after --from.
import { parseArgs } from "node:util";
import { ConfigError } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { SCHEDULE_TIME_ZONE } from "../suppliers/settings.js";
import { type Account, centsToUsd, type MonthPayment } from "./balance.js";
import { type OwnerCostReport, readOwnerReport } from "./store.js";

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

// A day of the calendar: 2026-02-31 is no day, though Date.parse takes it for March 3
export function dayOption(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!CALENDAR_DAY.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ConfigError(`--${name} must be a day as YYYY-MM-DD, got "${value}"`);
  }
  return value;
}

// The account in one line; pure
export function accountLine(account: Account): string {
  const rest = account.overpaidCents > 0 ? `overpaid $${centsToUsd(account.overpaidCents)}` : `due $${centsToUsd(account.dueCents)}`;
  return `account of all time: costs $${centsToUsd(account.totalCents)}, paid $${centsToUsd(account.paidCents)}, ${rest}`;
}

function monthPaymentText(status: MonthPayment): string {
  switch (status.kind) {
    case "paid":
      return "paid";
    case "partial":
      return `partly paid, $${centsToUsd(status.leftCents)} left`;
    case "unpaid":
      return "not paid";
    default:
      return status satisfies never;
  }
}

// The months the period [fromDay, toDay) touches that have something to pay, the oldest first
function periodMonthLines(report: OwnerCostReport): string[] {
  const fromMonth = report.fromDay.slice(0, "YYYY-MM".length);
  return [...report.account.months]
    .filter(([month]) => month >= fromMonth && `${month}-01` < report.toDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, status]) => `${month}: ${monthPaymentText(status)}`);
}

// The report's lines; pure
export function reportLines(report: OwnerCostReport): string[] {
  return [...costLines(report), accountLine(report.account), ...periodMonthLines(report)];
}

function costLines(report: OwnerCostReport): string[] {
  const head = `AI costs ${report.fromDay} to ${report.toDay} (${SCHEDULE_TIME_ZONE}, the last day not included)`;
  if (!report.lines.length) return [head, "no paid actions"];
  const lines = report.lines.map((line) => {
    const markup = line.minMarkup === line.maxMarkup ? `x${line.minMarkup}` : `x${line.minMarkup}-${line.maxMarkup}`;
    return `${line.action} ${line.provider} ${line.model}: ${line.count} actions, tokens in ${line.inputTokens} out`
      + ` ${line.outputTokens}, photos ${line.photos}, text chars ${line.textChars}; list $${line.listUsd},`
      + ` client $${line.clientUsd} (${markup})`;
  });
  return [head, ...lines, `total: list $${report.listUsd}, client $${report.clientUsd}`];
}

export async function runCostsReport(db: PrismaClient, argv: string[], log: (line: string) => void): Promise<void> {
  let values: { from?: string; to?: string };
  try {
    ({ values } = parseArgs({ args: argv, options: { from: { type: "string" }, to: { type: "string" } }, strict: true }));
  } catch (error) {
    // An unknown option is the operator's slip, said in one line like a broken day
    throw new ConfigError(`${error instanceof Error ? error.message : String(error)}; the options: --from, --to`);
  }
  const fromDay = dayOption("from", values.from);
  const toDay = dayOption("to", values.to);
  const report = await readOwnerReport(db, SCHEDULE_TIME_ZONE, fromDay, toDay);
  // Checked on the period read: --to alone falls before this month's start just as well
  if (report.fromDay >= report.toDay) throw new ConfigError(`--to must be after ${report.fromDay}, got ${report.toDay}`);
  for (const line of reportLines(report)) log(line);
}
