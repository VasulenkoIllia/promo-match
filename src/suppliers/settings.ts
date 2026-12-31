// The settings of a supplier on its card (docs/integrations.md, «Постачальники»; decisions 2026-11-29, 2026-12-07): the
// days and the hour the import reads it, its pause, our discount and the team's notes. The import reads all but the
// notes at its start (src/worker.ts), the screen all of them (src/suppliers/settings-routes.ts). The server reads this
// file, so it imports no adapter.
import type { PrismaClient } from "../generated/prisma/client.js";
import { defaultDiscount } from "./discounts.js";

// The import job runs on the server's cron every hour at :17 (docs/deployment.md, «Розклад»): a day and an hour are
// this zone's, whatever the container's own zone
export const SCHEDULE_TIME_ZONE = "Europe/Kyiv";
// ISO days of the week, Monday 1
export const ISO_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
export const HOURS_PER_DAY = 24;
// The night run at 01:17: the hour of a source with no settings row, of the rows of before the hour was set (migration
// source_import_hour) and of the competitors, whose import has no card
export const DEFAULT_IMPORT_HOUR = 1;
export const MAX_NOTES_CHARS = 2_000;

const WEEKDAY_NAMES: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// A moment as the schedule sees it, in SCHEDULE_TIME_ZONE
export interface ScheduleClock {
  // YYYY-MM-DD
  day: string;
  // ISO, Monday 1
  weekday: number;
  // 0 to 23
  hour: number;
}

export function clockIn(at: Date, timeZone = SCHEDULE_TIME_ZONE): ScheduleClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((each) => each.type === type)?.value ?? "";
  const name = part("weekday");
  const weekday = Object.hasOwn(WEEKDAY_NAMES, name) ? WEEKDAY_NAMES[name] : undefined;
  const day = `${part("year")}-${part("month")}-${part("day")}`;
  const hour = /^\d{2}$/.test(part("hour")) ? Number(part("hour")) : Number.NaN;
  // A day of empty parts would match every run's and take each source as done today: a stop says so instead
  if (weekday === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !(hour >= 0 && hour < HOURS_PER_DAY)) {
    throw new Error(`no day, weekday or hour in "${parts.map((each) => each.value).join("")}"`);
  }
  return { day, weekday, hour };
}

// What the import takes from a source's settings row
export interface SourceSchedule {
  isPaused: boolean;
  weekdays: number[];
  importHour: number;
  discountPercent: number | null;
}

export type SkipReason = "paused" | "not today" | "not set up" | "later today" | "done today";

export interface NightlyPlan {
  due: string[];
  skipped: { code: string; reason: SkipReason }[];
}

// The hour of today's latest import of each source that started today, in SCHEDULE_TIME_ZONE (importedToday)
export type ImportedToday = ReadonlyMap<string, number>;

// A source of that hour is due once its hour has come today and no import of it started since: a manual one counts,
// and so does one that failed, so a failing supplier is not asked again every hour. An hour the job missed (a run still
// going, a deploy holding the lock, the hour that the change to summer time skips) is so made up at a later hour of
// the same day, and an hour that comes twice (back to winter time) reads the source once.
export function hourSkipReason(importHour: number, clock: ScheduleClock, importedHour: number | undefined):
  "later today" | "done today" | undefined {
  if (clock.hour < importHour) return "later today";
  return importedHour !== undefined && importedHour >= importHour ? "done today" : undefined;
}

function skipReason(schedule: SourceSchedule | undefined, clock: ScheduleClock | null, importedHour: number | undefined):
  SkipReason | undefined {
  if (!schedule) return "not set up";
  if (schedule.isPaused) return "paused";
  if (clock === null) return undefined;
  if (!schedule.weekdays.includes(clock.weekday)) return "not today";
  return hourSkipReason(schedule.importHour, clock, importedHour);
}

// The suppliers a run without --only reads, in the registry's order: set up on the card, not paused, with this day
// among its days and due at this hour (hourSkipReason); a null clock is any day and hour (a probe). A source with no
// row is new: its first import is by hand with --only (decision 2026-11-29).
export function nightlyPlan(codes: readonly string[], schedules: ReadonlyMap<string, SourceSchedule>,
  clock: ScheduleClock | null, imported: ImportedToday): NightlyPlan {
  const plan: NightlyPlan = { due: [], skipped: [] };
  for (const code of codes) {
    const reason = skipReason(schedules.get(code), clock, imported.get(code));
    if (reason) plan.skipped.push({ code, reason });
    else plan.due.push(code);
  }
  return plan;
}

// The hours of the latest imports (readLatestImports) that started on the clock's day
export function importedToday(latest: ReadonlyMap<string, Date>, clock: ScheduleClock, timeZone = SCHEDULE_TIME_ZONE):
  Map<string, number> {
  const hours = new Map<string, number>();
  for (const [code, startedAt] of latest) {
    const started = clockIn(startedAt, timeZone);
    if (started.day === clock.day) hours.set(code, started.hour);
  }
  return hours;
}

// A day in the zone is at most 25 hours long (back to winter time)
const LATEST_IMPORT_WINDOW_SECONDS = 25 * 3600;

// The start of each source's latest import, of any status, within the last day: a dry run writes no run
export async function readLatestImports(db: PrismaClient): Promise<Map<string, Date>> {
  const rows = await db.$queryRaw<{ code: string; startedAt: Date }[]>`
    SELECT s.code, max(r.started_at) AS "startedAt" FROM sync_run r JOIN source s ON s.id = r.source_id
    WHERE r.kind = 'catalog' AND r.started_at > now() - make_interval(secs => ${LATEST_IMPORT_WINDOW_SECONDS})
    GROUP BY s.code`;
  return new Map(rows.map((row) => [row.code, row.startedAt]));
}

interface ScheduleRow extends SourceSchedule {
  code: string;
}

export async function readSchedules(db: PrismaClient): Promise<Map<string, SourceSchedule>> {
  const rows = await db.$queryRaw<ScheduleRow[]>`
    SELECT s.code, ss.is_paused AS "isPaused", ss.weekdays::integer[] AS weekdays, ss.import_hour::integer AS "importHour",
      ss.discount_percent::integer AS "discountPercent"
    FROM source_settings ss JOIN source s ON s.id = ss.source_id WHERE s.kind = 'supplier'`;
  return new Map(rows.map(({ code, ...schedule }) => [code, schedule]));
}

// The card's view of the settings
export interface SupplierSettings {
  // false: no row yet, the values below are what the import takes then
  isSetUp: boolean;
  isPaused: boolean;
  weekdays: number[];
  // In SCHEDULE_TIME_ZONE, 0 to 23; the job starts at :17
  importHour: number;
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
  importHour: number;
  discountPercent: number | null;
  notes: string | null;
}

// A save says only what the admin changed: a card left open would otherwise write back the pause, the schedule and the
// discount another admin has changed since (acceptance 2026-12-31)
export type SettingsChange = Partial<SettingsInput>;

export class SettingsInputError extends Error {}

// After the body schema (src/suppliers/settings-routes.ts): the days sorted without repeats, the notes trimmed (none
// when empty), a discount where and only where the supplier takes one. A setting left out stays left out
export function parseSettings(code: string, body: SettingsChange): SettingsChange {
  const { weekdays, discountPercent, notes } = body;
  const takesDiscount = defaultDiscount(code) !== undefined;
  if (takesDiscount && discountPercent === null) throw new SettingsInputError(`${code} takes a discount: give its percent`);
  if (!takesDiscount && typeof discountPercent === "number") throw new SettingsInputError(`${code} takes no discount`);
  return {
    ...body,
    ...(weekdays === undefined ? {} : { weekdays: [...new Set(weekdays)].sort((left, right) => left - right) }),
    ...(notes === undefined ? {} : { notes: notes?.trim() || null }),
  };
}

interface SettingsRow {
  isPaused: boolean;
  weekdays: number[];
  importHour: number;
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
      isSetUp: false, isPaused: true, weekdays: [...ISO_WEEKDAYS], importHour: DEFAULT_IMPORT_HOUR,
      discountPercent: defaultDiscountPercent,
      defaultDiscountPercent, notes: null, updatedAt: null, updatedBy: null,
    };
  }
  return {
    isSetUp: true, isPaused: row.isPaused, weekdays: row.weekdays, importHour: row.importHour, defaultDiscountPercent,
    discountPercent: defaultDiscountPercent === null ? null : row.discountPercent ?? defaultDiscountPercent,
    notes: row.notes,
    updatedAt: row.updatedById === null ? null : row.updatedAt.toISOString(),
    updatedBy: row.updatedBy?.login ?? null,
  };
}

const SETTINGS_SELECT = {
  isPaused: true, weekdays: true, importHour: true, discountPercent: true, notes: true, updatedAt: true, updatedById: true,
  updatedBy: { select: { login: true } },
} as const;

export interface SupplierSettingsService {
  // null: no supplier of that code
  read(code: string): Promise<SupplierSettings | null>;
  // What the change leaves out stays as it is; a supplier not set up yet gets there what its card showed (settingsView)
  save(code: string, change: SettingsChange, userId: number): Promise<SupplierSettings | null>;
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
    async save(code, change, userId) {
      const sourceId = await supplierId(code);
      if (sourceId === undefined) return null;
      const { isPaused, weekdays, importHour, discountPercent, notes } = settingsView(code, null);
      const data = { ...change, updatedAt: new Date(), updatedById: userId };
      const row = await db.sourceSettings.upsert({
        where: { sourceId }, create: { sourceId, isPaused, weekdays, importHour, discountPercent, notes, ...data },
        update: data, select: SETTINGS_SELECT,
      });
      return settingsView(code, row);
    },
  };
}
