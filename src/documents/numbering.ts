// The series of numbers of the clients and the documents (docs/integrations.md, «Документи»): a prefix and the next
// number of each, set by the admin. A number is given once and never again.
import { Prisma } from "../generated/prisma/client.js";
import { NumberedKind } from "../generated/prisma/enums.js";
import { DocumentSettingsError } from "./errors.js";

// The one after it still fits the CHECK of the column, 999999999
export const MAX_NEXT_NUMBER = 999_999_998;
export const MAX_PREFIX_CHARS = 20;

export interface Series {
  prefix: string;
  nextNumber: number;
}

export function numberText(prefix: string, number: number): string {
  return `${prefix}${number}`;
}

// The next number of a series, taken inside the transaction that writes what it numbers: the update holds the row until
// the commit, so two at once get two numbers, and a write that fails gives its number back
export async function takeNumber(tx: Prisma.TransactionClient, kind: NumberedKind): Promise<string> {
  const { prefix, nextNumber } = await tx.numbering.update({
    where: { kind }, data: { nextNumber: { increment: 1 } }, select: { prefix: true, nextNumber: true },
  });
  return numberText(prefix, nextNumber - 1);
}

// Where the numbers of a kind are kept: each kind of document adds its own table here with its step of stage 10
const NUMBERED_TABLES: Partial<Record<NumberedKind, Prisma.Sql>> = {
  client: Prisma.sql`client`, offer: Prisma.sql`offer`, order_confirmation: Prisma.sql`order_confirmation`,
  delivery_note: Prisma.sql`delivery_note`, invoice: Prisma.sql`invoice`,
};

// The highest number already given with this prefix; null: none
async function highestGiven(tx: Prisma.TransactionClient, kind: NumberedKind, prefix: string): Promise<number | null> {
  const table = NUMBERED_TABLES[kind];
  if (!table) return null;
  const start = prefix.length + 1;
  const [row] = await tx.$queryRaw<{ highest: number | null }[]>`
    SELECT max(substr(number, ${start}::integer)::integer) AS highest FROM ${table}
    WHERE starts_with(number, ${prefix}) AND substr(number, ${start}::integer) ~ '^[0-9]{1,9}$'`;
  return row?.highest ?? null;
}

// The series changed, each as setSeries takes it. DocumentSettingsError names every one it refuses, a line each, so that
// the numbers taken are put right at once and not one a save
export async function setAllSeries(tx: Prisma.TransactionClient, changes: Partial<Record<NumberedKind, Partial<Series>>>): Promise<void> {
  const refusals: string[] = [];
  // In one order for every save, so two at once wait for each other instead of deadlocking
  for (const kind of Object.values(NumberedKind)) {
    const change = changes[kind];
    if (!change) continue;
    try {
      await setSeries(tx, kind, change);
    } catch (error) {
      if (!(error instanceof DocumentSettingsError)) throw error;
      refusals.push(error.message);
    }
  }
  if (refusals.length) throw new DocumentSettingsError(refusals.join("\n"));
}

// Sets a series to go on from a number above every one it has given: a lower one would come to a number that is taken
export async function setSeries(tx: Prisma.TransactionClient, kind: NumberedKind, change: Partial<Series>): Promise<void> {
  // Before the check: a client or a document being made meanwhile holds this row until its number is there to see
  await tx.$queryRaw`SELECT kind FROM numbering WHERE kind = ${kind}::numbered_kind FOR UPDATE`;
  const was = await tx.numbering.findUniqueOrThrow({ where: { kind }, select: { prefix: true, nextNumber: true } });
  const next = { ...was, ...change };
  const highest = await highestGiven(tx, kind, next.prefix);
  if (highest !== null && next.nextNumber <= highest) {
    throw new DocumentSettingsError(`${kind}: number ${numberText(next.prefix, highest)} is given already, go on from ${highest + 1} or above`);
  }
  await tx.numbering.update({ where: { kind }, data: next });
}
