// The settings of a supplier on its card (docs/integrations.md, «Постачальники»; decisions 2026-11-29): the nights the
// nightly import reads it, its pause, our discount and the team's notes. The import reads the first three at its start
// (src/worker.ts), the screen all of them (src/suppliers/settings-routes.ts). The server reads this file, so it
// imports no adapter.
import type { PrismaClient } from "../generated/prisma/client.js";
import { defaultDiscount } from "./discounts.js";

// The nightly job runs on the server's cron at 01:17 in this zone (docs/deployment.md, «Розклад»): a night is the day
// it starts on there, whatever the container's own zone
export const SCHEDULE_TIME_ZONE = "Europe/Kyiv";
// ISO days of the week, Monday 1
export const ISO_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
export const MAX_NOTES_CHARS = 2_000;

const WEEKDAY_NAMES: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function weekdayIn(at: Date, timeZone = SCHEDULE_TIME_ZONE): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(at);
  const day = Object.hasOwn(WEEKDAY_NAMES, name) ? WEEKDAY_NAMES[name] : undefined;
  if (day === undefined) throw new Error(`no weekday in "${name}"`);
  return day;
}

// What the import takes from a source's settings row
export interface SourceSchedule {
  isPaused: boolean;
  weekdays: number[];
  discountPercent: number | null;
}

export type SkipReason = "paused" | "not today" | "not set up";

export interface NightlyPlan {
  due: string[];
  skipped: { code: string; reason: SkipReason }[];
}

// The suppliers a run without --only reads, in the registry's order: set up on the card, not paused, with this day
// among its days; a null day is any day (a probe). A source with no row is new: its first import is by hand with --only
// (decision 2026-11-29).
export function nightlyPlan(codes: readonly string[], schedules: ReadonlyMap<string, SourceSchedule>,
  weekday: number | null): NightlyPlan {
  const plan: NightlyPlan = { due: [], skipped: [] };
  for (const code of codes) {
    const schedule = schedules.get(code);
    const reason: SkipReason | undefined = !schedule ? "not set up" : schedule.isPaused ? "paused"
      : weekday === null || schedule.weekdays.includes(weekday) ? undefined : "not today";
    if (reason) plan.skipped.push({ code, reason });
    else plan.due.push(code);
  }
  return plan;
}

interface ScheduleRow {
  code: string;
  isPaused: boolean;
  weekdays: number[];
  discountPercent: number | null;
}

export async function readSchedules(db: PrismaClient): Promise<Map<string, SourceSchedule>> {
  const rows = await db.$queryRaw<ScheduleRow[]>`
    SELECT s.code, ss.is_paused AS "isPaused", ss.weekdays::integer[] AS weekdays, ss.discount_percent::integer AS "discountPercent"
    FROM source_settings ss JOIN source s ON s.id = ss.source_id WHERE s.kind = 'supplier'`;
  return new Map(rows.map(({ code, ...schedule }) => [code, schedule]));
}

// The card's view of the settings
export interface SupplierSettings {
  // false: no row yet, the values below are what the import takes then
  isSetUp: boolean;
  isPaused: boolean;
  weekdays: number[];
  // null for a supplier that takes no discount
  discountPercent: number | null;
  // The code's percent, beside the field; null as above
  defaultDiscountPercent: number | null;
  notes: string | null;
  // ISO time; null for a row the migration made, or none
  updatedAt: string | null;
  // The login of who saved them; null as above
  updatedBy: string | null;
}

export interface SettingsInput {
  isPaused: boolean;
  weekdays: number[];
  discountPercent: number | null;
  notes: string | null;
}

export class SettingsInputError extends Error {}

// After the body schema (src/suppliers/settings-routes.ts): the days sorted without repeats, the notes trimmed (none
// when empty), a discount where and only where the supplier takes one
export function parseSettings(code: string, body: SettingsInput): SettingsInput {
  const takesDiscount = defaultDiscount(code) !== undefined;
  if (takesDiscount && body.discountPercent === null) throw new SettingsInputError(`${code} takes a discount: give its percent`);
  if (!takesDiscount && body.discountPercent !== null) throw new SettingsInputError(`${code} takes no discount`);
  const notes = body.notes?.trim() ?? "";
  return {
    isPaused: body.isPaused,
    weekdays: [...new Set(body.weekdays)].sort((left, right) => left - right),
    discountPercent: body.discountPercent,
    notes: notes || null,
  };
}

interface SettingsRow {
  isPaused: boolean;
  weekdays: number[];
  discountPercent: number | null;
  notes: string | null;
  updatedAt: Date;
  updatedById: number | null;
  updatedBy: { login: string } | null;
}

export function settingsView(code: string, row: SettingsRow | null): SupplierSettings {
  const defaultDiscountPercent = defaultDiscount(code) ?? null;
  if (!row) {
    return {
      isSetUp: false, isPaused: true, weekdays: [...ISO_WEEKDAYS], discountPercent: defaultDiscountPercent,
      defaultDiscountPercent, notes: null, updatedAt: null, updatedBy: null,
    };
  }
  return {
    isSetUp: true, isPaused: row.isPaused, weekdays: row.weekdays, defaultDiscountPercent,
    discountPercent: defaultDiscountPercent === null ? null : row.discountPercent ?? defaultDiscountPercent,
    notes: row.notes,
    updatedAt: row.updatedById === null ? null : row.updatedAt.toISOString(),
    updatedBy: row.updatedBy?.login ?? null,
  };
}

const SETTINGS_SELECT = {
  isPaused: true, weekdays: true, discountPercent: true, notes: true, updatedAt: true, updatedById: true,
  updatedBy: { select: { login: true } },
} as const;

export interface SupplierSettingsService {
  // null: no supplier of that code
  read(code: string): Promise<SupplierSettings | null>;
  save(code: string, input: SettingsInput, userId: number): Promise<SupplierSettings | null>;
}

export function createSupplierSettingsService(db: PrismaClient): SupplierSettingsService {
  const supplierId = async (code: string) =>
    (await db.source.findFirst({ where: { code, kind: "supplier" }, select: { id: true } }))?.id;
  return {
    async read(code) {
      const sourceId = await supplierId(code);
      if (sourceId === undefined) return null;
      return settingsView(code, await db.sourceSettings.findUnique({ where: { sourceId }, select: SETTINGS_SELECT }));
    },
    async save(code, input, userId) {
      const sourceId = await supplierId(code);
      if (sourceId === undefined) return null;
      const data = { ...input, updatedAt: new Date(), updatedById: userId };
      const row = await db.sourceSettings.upsert({
        where: { sourceId }, create: { sourceId, ...data }, update: data, select: SETTINGS_SELECT,
      });
      return settingsView(code, row);
    },
  };
}
