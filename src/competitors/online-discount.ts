// The discount a competitor gives on every order placed on its site (decision 2026-12-28; docs/integrations.md,
// «Знижка за онлайн-замовлення»). The collection service's prices are without it, and so is the database: the price less
// the discount is made when a price is shown, beside the site's own, and no search, order or matching reads it. The
// percent is the admin's setting, kept in the competitor's row of source_settings.
import type { PrismaClient } from "../generated/prisma/client.js";
import { lessPercent } from "../suppliers/discounts.js";
import { DEFAULT_IMPORT_HOUR, ISO_WEEKDAYS } from "../suppliers/settings.js";
import { perPiece } from "./competitor-f.js";
import { type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

// The percent the sites promise, until the admin saves another; a competitor not here gives no such discount
const ONLINE_DISCOUNT_DEFAULTS: Partial<Record<CompetitorCode, number>> = { "competitor-b": 3, "competitor-c": 3 };

function defaultOnlineDiscount(code: string): number | undefined {
  return isCompetitorCode(code) ? ONLINE_DISCOUNT_DEFAULTS[code] : undefined;
}

// saved: the source's source_settings.discount_percent, which for a supplier is our discount and no online one. null: no
// second price is shown, 0 saved by the admin among them
export function onlineDiscountOf(code: string, saved: number | null): number | null {
  const byDefault = defaultOnlineDiscount(code);
  return byDefault === undefined ? null : (saved ?? byDefault) || null;
}

export interface OnlinePrice {
  percent: number;
  // Rounded to a cent, as a shop's basket is
  amount: string;
}

const CENT_PLACES = 2;

// Half a cent up, on the digits
function toCents(amount: string): string {
  const [whole = "", fraction = ""] = amount.split(".");
  const cents = ((BigInt(`${whole}${fraction.padEnd(3, "0").slice(0, 3)}`) + 5n) / 10n).toString().padStart(3, "0");
  return `${cents.slice(0, -2)}.${cents.slice(-2)}`;
}

// amount: a price per piece or the sum of a run. A run's sum is made from its sum, never from the rounded price per
// piece: 500 × 1.01 = 505.00 is 489.85 less 3%, not 500 × 0.98
export function onlinePrice(amount: string, percent: number): OnlinePrice {
  return { percent, amount: toCents(lessPercent(amount, percent)) };
}

// A run of so many pieces ordered online: its sum, and the price per piece out of that sum, before it is rounded
export function onlineRun(total: string, quantity: number, percent: number): { unitPrice: string; total: string } {
  const sum = lessPercent(total, percent);
  return { unitPrice: perPiece(sum, quantity, CENT_PLACES), total: toCents(sum) };
}

// A price or a step of its scale with the online one beside it; as it was without a discount
export function withOnlinePrice<T extends { amount: string }>(price: T, percent: number | null): T & { online?: OnlinePrice } {
  return percent === null ? price : { ...price, online: onlinePrice(price.amount, percent) };
}

// A competitor's online discount as «Постачальники» shows it
export interface OnlineDiscount {
  code: string;
  name: string;
  // 0: turned off
  percent: number;
  defaultPercent: number;
  // ISO time and the login of the last save; null: never saved
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface OnlineDiscountService {
  // The competitors of the database that give one, by code
  list(): Promise<OnlineDiscount[]>;
  // null: no such competitor, or it gives none
  save(code: string, percent: number, userId: number): Promise<OnlineDiscount | null>;
}

const SOURCE_SELECT = {
  id: true, code: true, name: true,
  settings: { select: { discountPercent: true, updatedAt: true, updatedBy: { select: { login: true } } } },
} as const;

interface SourceRow {
  code: string;
  name: string;
  settings: { discountPercent: number | null; updatedAt: Date; updatedBy: { login: string } | null } | null;
}

export function onlineDiscountView({ code, name, settings }: SourceRow): OnlineDiscount | null {
  const defaultPercent = defaultOnlineDiscount(code);
  if (defaultPercent === undefined) return null;
  return {
    code, name, percent: settings?.discountPercent ?? defaultPercent, defaultPercent,
    updatedAt: settings?.updatedAt.toISOString() ?? null, updatedBy: settings?.updatedBy?.login ?? null,
  };
}

export function createOnlineDiscountService(db: PrismaClient): OnlineDiscountService {
  return {
    async list() {
      const sources = await db.source.findMany({
        where: { kind: "competitor", code: { in: Object.keys(ONLINE_DISCOUNT_DEFAULTS) } }, select: SOURCE_SELECT, orderBy: { code: "asc" },
      });
      return sources.flatMap((source) => onlineDiscountView(source) ?? []);
    },
    async save(code, percent, userId) {
      if (defaultOnlineDiscount(code) === undefined) return null;
      const source = await db.source.findFirst({ where: { code, kind: "competitor" }, select: { id: true } });
      if (!source) return null;
      const saved = { discountPercent: percent, updatedAt: new Date(), updatedById: userId };
      await db.sourceSettings.upsert({
        where: { sourceId: source.id },
        // The days and the hour the competitors are read at (src/worker.ts), which nobody sets: the row is for the percent
        create: { sourceId: source.id, isPaused: false, weekdays: [...ISO_WEEKDAYS], importHour: DEFAULT_IMPORT_HOUR, ...saved },
        update: saved,
      });
      const row = await db.source.findUniqueOrThrow({ where: { id: source.id }, select: SOURCE_SELECT });
      return onlineDiscountView(row);
    },
  };
}
