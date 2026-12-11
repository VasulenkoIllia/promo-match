// WORKER=costs-payments: the owner enters and removes the client's payments for the AI costs on the server (owner's
// decision 2026-12-11, docs/decisions.md; docs/deployment.md, «Ручні задачі»):
//   pnpm run costs:payments add <usd> --on YYYY-MM-DD [--again] | remove <id> | list
// <usd> as the invoice says it, 20 or 20.50; the day is Kyiv's (SCHEDULE_TIME_ZONE) and not after today. add refuses
// a payment of the same day and amount as one there is, a command run twice, unless --again. A correction removes the
// payment and adds the right one. Each command ends with the account of all time (src/costs/balance.ts).
import { parseArgs } from "node:util";
import { ConfigError } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { clockIn, SCHEDULE_TIME_ZONE } from "../suppliers/settings.js";
import { centsToUsd } from "./balance.js";
import { accountLine, dayOption } from "./report.js";
import { readOwnerPayments } from "./store.js";

const USAGE = "usage: add <usd> --on YYYY-MM-DD [--again] | remove <id> | list";
// ai_cost_payment.usd is numeric(12, 2): up to 10 digits before the point and 2 after it
const USD_FORMAT = /^(\d{1,10})(?:\.(\d{1,2}))?$/;
// ai_cost_payment.id is a serial
const ID_FORMAT = /^[1-9]\d{0,8}$/;

type Log = (line: string) => void;

export type PaymentCommand =
  | { kind: "add"; cents: number; paidOn: string; isAgain: boolean }
  | { kind: "remove"; id: number }
  | { kind: "list" };

// "20" → 2000, "20.5" → 2050
export function paymentCents(raw: string): number {
  const match = USD_FORMAT.exec(raw);
  const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : 0;
  if (!(cents > 0)) {
    throw new ConfigError(`<usd> must be an amount above 0 with up to 2 decimal places, as 20 or 20.50, got "${raw}"`);
  }
  return cents;
}

// today: Kyiv's day, YYYY-MM-DD; pure
export function paymentCommand(argv: string[], today: string): PaymentCommand {
  let parsed: { values: { on?: string; again?: boolean }; positionals: string[] };
  try {
    parsed = parseArgs({
      args: argv, options: { on: { type: "string" }, again: { type: "boolean" } }, allowPositionals: true, strict: true,
    });
  } catch (error) {
    throw new ConfigError(`${error instanceof Error ? error.message : String(error)}; ${USAGE}`);
  }
  const { values: { on, again }, positionals: [name, value, ...rest] } = parsed;
  const isAdd = name === "add";
  const hasOptions = on !== undefined || again !== undefined;
  if (rest.length || (name === "list" ? value !== undefined : value === undefined) || (!isAdd && hasOptions)) {
    throw new ConfigError(USAGE);
  }
  if (name === "list") return { kind: "list" };
  if (name === "remove" && value !== undefined) {
    if (!ID_FORMAT.test(value)) throw new ConfigError(`<id> must be a payment's number from the list, got "${value}"`);
    return { kind: "remove", id: Number(value) };
  }
  if (!isAdd || value === undefined) throw new ConfigError(USAGE);
  const cents = paymentCents(value);
  const paidOn = dayOption("on", on);
  if (paidOn === undefined) throw new ConfigError(`add needs --on, the day of the payment; ${USAGE}`);
  if (paidOn > today) throw new ConfigError(`--on must not be after today, ${today}, got ${paidOn}`);
  return { kind: "add", cents, paidOn, isAgain: again === true };
}

async function addPayment(db: PrismaClient, command: Extract<PaymentCommand, { kind: "add" }>, log: Log): Promise<void> {
  const usd = centsToUsd(command.cents);
  // One statement: a later run of the same command finds this one's row. Two at the same instant could both write, which
  // one owner typing a command does not do
  const added = await db.$queryRaw<{ id: number }[]>`
    INSERT INTO ai_cost_payment (paid_on, usd)
    SELECT ${command.paidOn}::date, ${usd}::numeric
    WHERE ${command.isAgain}::boolean OR NOT EXISTS (
      SELECT 1 FROM ai_cost_payment WHERE paid_on = ${command.paidOn}::date AND usd = ${usd}::numeric
    )
    RETURNING id`;
  const [row] = added;
  if (!row) {
    throw new ConfigError(`a payment of $${usd} on ${command.paidOn} is there already (list shows it); to add one more, run`
      + " with --again");
  }
  log(`added payment ${row.id}: $${usd} on ${command.paidOn}`);
}

async function removePayment(db: PrismaClient, id: number, log: Log): Promise<void> {
  const [row] = await db.$queryRaw<{ paidOn: string; usd: string }[]>`
    DELETE FROM ai_cost_payment WHERE id = ${id} RETURNING paid_on::text AS "paidOn", usd::text AS usd`;
  if (!row) throw new ConfigError(`no payment ${id}`);
  log(`removed payment ${id}: $${row.usd} on ${row.paidOn}`);
}

export async function runCostsPayments(db: PrismaClient, argv: string[], log: Log, now = new Date()): Promise<void> {
  const command = paymentCommand(argv, clockIn(now, SCHEDULE_TIME_ZONE).day);
  if (command.kind === "add") await addPayment(db, command, log);
  if (command.kind === "remove") await removePayment(db, command.id, log);
  const { payments, account } = await readOwnerPayments(db, SCHEDULE_TIME_ZONE);
  if (command.kind === "list") {
    if (!payments.length) log("no payments");
    for (const payment of payments) log(`payment ${payment.id}: $${payment.usd} on ${payment.paidOn}`);
  }
  log(accountLine(account));
}
