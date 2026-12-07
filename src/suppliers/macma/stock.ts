// The stock files of Macma and Easy Gifts (docs/integrations.md, «Macma і Easy Gifts»; owner's choice 2026-12-07): one
// record per variant (ARTIKELNR), KW1..KW4 the numbers of four ISO weeks from the week the file was written, STOCK1..4
// what there is in each of them, NEAR_FUTURE and FUTURE what there is later, RESERVATION what is reserved. The quantities
// are running totals: STOCK1 is the stock now, a rise to STOCK2..4 an arrival in that week (dated its Monday), a rise
// to NEAR_FUTURE and on to FUTURE an arrival without a date. Pure.
import { type Checks, uniqueRecords } from "../checks.js";
import { cleanText, isBlank, parseInteger } from "../normalize.js";
import type { ArrivalInput, StockInput } from "../types.js";
import type { DataSet } from "./dataset.js";

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;
// The shop rebuilds the file every morning and the night reads it about 20 h on: an older one means the rebuild
// stalled, and the search would still take its stock as fresh (freshStock) till the next import
const MAX_FILE_AGE_MS = 36 * MS_PER_HOUR;
const DAYS_PER_WEEK = 7;
const MAX_ISO_WEEK = 53;
// 4 January is in week 1 of its ISO year, and a week is in the ISO year of its Thursday
const WEEK_ONE_DAY = 4;
const THURSDAY_AFTER_MONDAY_DAYS = 3;
const ISO_DATE_LENGTH = 10;
const DATED_WEEKS = [2, 3, 4] as const;
// After the weekly totals, in this order
const UNDATED_TOTALS = ["NEAR_FUTURE", "FUTURE"] as const;
// Sorts after every date
const UNDATED = "9999-12-31";

type Row = Record<string, unknown>;

export interface StockFile {
  // The record tag: STOCK_MACMA, STOCK_EASY
  tag: string;
  dataSet: DataSet;
  // The file's Last-Modified as an ISO time; null when it was not sent
  updatedAt: string | null;
  // When it was read, ISO: the weeks are placed from updatedAt, without one from this
  readAt: string;
}

interface VariantStocks {
  stocks: Map<string, StockInput>;
  // The stock record of each variant that has one, for raw_record
  records: Map<string, Row>;
}

// The Monday of ISO week `week` of ISO year `year`, at midnight UTC; null when that year has no such week (52 weeks)
export function isoWeekMonday(year: number, week: number): Date | null {
  if (!Number.isInteger(week) || week < 1 || week > MAX_ISO_WEEK) return null;
  const dayOne = Date.UTC(year, 0, WEEK_ONE_DAY);
  const daysFromMonday = (new Date(dayOne).getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
  const monday = dayOne + ((week - 1) * DAYS_PER_WEEK - daysFromMonday) * MS_PER_DAY;
  return new Date(monday + THURSDAY_AFTER_MONDAY_DAYS * MS_PER_DAY).getUTCFullYear() === year ? new Date(monday) : null;
}

// "YYYY-MM-DD" of the Monday of week `week` nearest to the time the file was written: the file gives the week's
// number alone, and its weeks run on over the turn of a year (2026 has 53 weeks, then week 1 of 2027)
export function weekMonday(week: number, writtenAt: Date): string | null {
  const year = writtenAt.getUTCFullYear();
  const distance = (monday: Date) => Math.abs(monday.getTime() - writtenAt.getTime());
  const nearest = [year - 1, year, year + 1].map((each) => isoWeekMonday(each, week))
    .reduce<Date | null>((best, monday) => (monday && (!best || distance(monday) < distance(best)) ? monday : best), null);
  return nearest ? nearest.toISOString().slice(0, ISO_DATE_LENGTH) : null;
}

// For the import report: the file's Last-Modified is the only time it gives, so a file without one or an old one is
// said beside the counts (as Midocean's files are)
export function stockFileWarning(file: StockFile): string | undefined {
  if (file.updatedAt === null) return `${file.tag} file sent no readable Last-Modified: its weeks are placed from the time it was read`;
  const ageMs = Date.parse(file.readAt) - Date.parse(file.updatedAt);
  return ageMs > MAX_FILE_AGE_MS ? `${file.tag} file is ${Math.floor(ageMs / MS_PER_HOUR)} h old` : undefined;
}

// One record's stock; null when STOCK1 does not read. A total lower than the one before (stock already promised) is
// counted, and the next rise is counted from it.
export function macmaStock(row: Row, writtenAt: Date, sourceUpdatedAt: string | null, checks: Checks): StockInput | null {
  const sku = cleanText(row.ARTIKELNR) ?? undefined;
  const total = (field: string) => checks.read("stock quantities", row[field], parseInteger, sku);
  const inStock = total("STOCK1");
  if (inStock === null) {
    checks.add("stock records without STOCK1", sku);
    return null;
  }
  const dateOf = (field: string) => {
    const week = checks.read("stock weeks", row[field], parseInteger, sku);
    const date = week === null ? null : weekMonday(week, writtenAt);
    if (week !== null && date === null) checks.add("stock weeks that are not ISO weeks", sku);
    return date;
  };
  const steps = [
    ...DATED_WEEKS.map((week) => ({ field: `STOCK${week}`, isDated: true, date: dateOf(`KW${week}`) })),
    ...UNDATED_TOTALS.map((field) => ({ field, isDated: false, date: null })),
  ];
  const arrivals: ArrivalInput[] = [];
  let before = inStock;
  for (const step of steps) {
    const after = total(step.field);
    if (after === null) {
      if (isBlank(row[step.field])) checks.add("blank stock totals", sku);
      continue;
    }
    if (after < before) checks.add("stock totals lower than the one before", sku);
    if (after > before) {
      if (step.isDated && step.date === null) checks.add("arrivals without a week", sku);
      arrivals.push({ date: step.date, quantity: after - before });
    }
    before = after;
  }
  arrivals.sort((left, right) => (left.date ?? UNDATED).localeCompare(right.date ?? UNDATED));
  return {
    inStock, reserved: total("RESERVATION"), onOrder: null,
    nextArrivalQuantity: arrivals[0]?.quantity ?? null, nextArrivalDate: arrivals[0]?.date ?? null,
    leadTime: null, arrivals, sourceUpdatedAt,
  };
}

// The stock of each variant by its ARTIKELNR as written, case and all, one record to one variant: a variant without a
// record of its own (those ending in F or H) has none, the base code's is not taken (owner's choice 2026-12-07). A
// variant without a record and a record without a variant (the file holds the supplier's whole stock) are counted.
export function variantStocks(file: StockFile, skus: readonly string[], checks: Checks): VariantStocks {
  for (let index = 0; index < file.dataSet.unreadRecords; index += 1) checks.add(`${file.tag} records with content not read`);
  const rows = new Map(uniqueRecords(file.dataSet.records, "ARTIKELNR", new Set(), `${file.tag} records`, checks));
  const writtenAt = new Date(file.updatedAt ?? file.readAt);
  const result: VariantStocks = { stocks: new Map(), records: new Map() };
  for (const sku of skus) {
    const row = rows.get(sku);
    if (!row) {
      checks.add("variants without a stock record", sku);
      continue;
    }
    result.records.set(sku, row);
    const stock = macmaStock(row, writtenAt, file.updatedAt, checks);
    if (stock) result.stocks.set(sku, stock);
  }
  const known = new Set(skus);
  for (const sku of rows.keys()) if (!known.has(sku)) checks.add("stock records without a variant", sku);
  return result;
}
