import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  clockIn, createSupplierSettingsService, hourSkipReason, importedToday, nightlyPlan, parseSettings, type ScheduleClock,
  SettingsInputError, settingsView, type SourceSchedule,
} from "./settings.js";

const schedule = (patch: Partial<SourceSchedule> = {}): SourceSchedule =>
  ({ isPaused: false, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 1, discountPercent: null, ...patch });
// Monday 2026-11-30 in Kyiv
const at = (hour: number, weekday = 1): ScheduleClock => ({ day: "2026-11-30", weekday, hour });

describe("clockIn", () => {
  // The job starts at 01:17 Kyiv time, which is the evening before in UTC: the day and the hour are Kyiv's
  it("reads the day, weekday and hour in Kyiv, not in UTC", () => {
    expect(clockIn(new Date("2026-11-29T23:17:00Z"))).toEqual({ day: "2026-11-30", weekday: 1, hour: 1 });
    expect(clockIn(new Date("2026-11-29T21:00:00Z"))).toEqual({ day: "2026-11-29", weekday: 7, hour: 23 });
    expect(clockIn(new Date("2026-07-05T22:17:00Z"))).toEqual({ day: "2026-07-06", weekday: 1, hour: 1 });
    expect(clockIn(new Date("2026-11-29T23:17:00Z"), "UTC")).toEqual({ day: "2026-11-29", weekday: 7, hour: 23 });
  });

  it("says midnight as hour 0", () => {
    expect(clockIn(new Date("2026-11-29T22:17:00Z")).hour).toBe(0);
  });

  // 2027-03-28: 03:00 becomes 04:00 in Kyiv; 2026-10-25: 04:00 becomes 03:00 again
  it("skips the hour 03 to summer time and has it twice back to winter time", () => {
    expect(clockIn(new Date("2027-03-28T00:17:00Z")).hour).toBe(2);
    expect(clockIn(new Date("2027-03-28T01:17:00Z")).hour).toBe(4);
    expect(clockIn(new Date("2026-10-25T00:17:00Z")).hour).toBe(3);
    expect(clockIn(new Date("2026-10-25T01:17:00Z")).hour).toBe(3);
  });
});

describe("hourSkipReason", () => {
  it("waits for the hour, then reads once a day", () => {
    expect(hourSkipReason(7, at(6), undefined)).toBe("later today");
    expect(hourSkipReason(7, at(7), undefined)).toBeUndefined();
    expect(hourSkipReason(7, at(7), 7)).toBe("done today");
  });

  // A run still going, a deploy holding the lock or the skipped hour 03 leaves the hour out: a later one makes it up
  it("makes up a missed hour later that day", () => {
    expect(hourSkipReason(3, at(4), undefined)).toBeUndefined();
    expect(hourSkipReason(7, at(23), undefined)).toBeUndefined();
  });

  // An import by hand before the hour reads the file of before; one since counts, and so does one that failed
  it("counts an import started from the hour on", () => {
    expect(hourSkipReason(7, at(8), 5)).toBeUndefined();
    expect(hourSkipReason(7, at(8), 7)).toBe("done today");
    expect(hourSkipReason(7, at(9), 8)).toBe("done today");
  });
});

describe("nightlyPlan", () => {
  it("reads in the registry's order those set up, not paused and with the day among theirs", () => {
    const schedules = new Map([
      ["axpol", schedule()], ["makito", schedule({ isPaused: true })], ["midocean", schedule({ weekdays: [1, 4] })],
      ["inspirion", schedule({ weekdays: [2] })],
    ]);
    expect(nightlyPlan(["axpol", "midocean", "inspirion", "makito", "anda"], schedules, at(1), new Map())).toEqual({
      due: ["axpol", "midocean"],
      skipped: [
        { code: "inspirion", reason: "not today" }, { code: "makito", reason: "paused" }, { code: "anda", reason: "not set up" },
      ],
    });
  });

  it("reads each supplier at its hour, once", () => {
    const schedules = new Map([["axpol", schedule()], ["macma", schedule({ importHour: 7 })], ["anda", schedule({ importHour: 7 })]]);
    const codes = ["axpol", "macma", "anda"];
    expect(nightlyPlan(codes, schedules, at(1), new Map())).toEqual({
      due: ["axpol"], skipped: [{ code: "macma", reason: "later today" }, { code: "anda", reason: "later today" }],
    });
    expect(nightlyPlan(codes, schedules, at(7), new Map([["axpol", 1], ["anda", 7]]))).toEqual({
      due: ["macma"], skipped: [{ code: "axpol", reason: "done today" }, { code: "anda", reason: "done today" }],
    });
  });

  it("leaves a paused supplier out on its days too", () => {
    const schedules = new Map([["axpol", schedule({ isPaused: true, weekdays: [3] })]]);
    expect(nightlyPlan(["axpol"], schedules, at(1, 3), new Map()).due).toEqual([]);
  });

  it("takes any day and hour for a probe, still without the paused and the new", () => {
    const schedules = new Map([
      ["axpol", schedule({ weekdays: [2], importHour: 23 })], ["makito", schedule({ isPaused: true })],
    ]);
    expect(nightlyPlan(["axpol", "makito", "anda"], schedules, null, new Map([["axpol", 23]]))).toEqual({
      due: ["axpol"], skipped: [{ code: "makito", reason: "paused" }, { code: "anda", reason: "not set up" }],
    });
  });
});

describe("importedToday", () => {
  it("keeps the Kyiv hour of the imports started on the clock's day", () => {
    const latest = new Map([
      ["axpol", new Date("2026-11-29T23:17:00Z")], ["macma", new Date("2026-11-30T05:17:00Z")],
      ["midocean", new Date("2026-11-29T21:59:00Z")],
    ]);
    expect(importedToday(latest, at(8))).toEqual(new Map([["axpol", 1], ["macma", 7]]));
  });
});

describe("parseSettings", () => {
  const body = { isPaused: false, weekdays: [5, 1, 5], importHour: 7, discountPercent: 30, notes: "  account says 40%  " };

  it("sorts the days without repeats and trims the notes", () => {
    expect(parseSettings("axpol", body)).toEqual({
      isPaused: false, weekdays: [1, 5], importHour: 7, discountPercent: 30, notes: "account says 40%",
    });
    expect(parseSettings("axpol", { ...body, notes: "   " }).notes).toBeNull();
    expect(parseSettings("axpol", { ...body, notes: null }).notes).toBeNull();
  });

  // The discount changes prices: only the suppliers whose adapter takes one have it
  it("asks a percent of Axpol and Blue Collection and refuses one for the others", () => {
    expect(() => parseSettings("bluecollection", { ...body, discountPercent: null })).toThrow(SettingsInputError);
    expect(() => parseSettings("midocean", body)).toThrow("midocean takes no discount");
    expect(parseSettings("midocean", { ...body, discountPercent: null }).discountPercent).toBeNull();
    expect(parseSettings("bluecollection", { ...body, discountPercent: 0 }).discountPercent).toBe(0);
  });

  it("leaves out what the body leaves out, for a supplier with a discount and without", () => {
    for (const code of ["axpol", "midocean"]) {
      expect(parseSettings(code, { notes: " x " })).toEqual({ notes: "x" });
      expect(parseSettings(code, { isPaused: true })).toEqual({ isPaused: true });
      expect(parseSettings(code, {})).toEqual({});
    }
  });
});

describe("save", () => {
  interface Written {
    create: Record<string, unknown>;
    update: Record<string, unknown>;
  }

  // The write of the one upsert; the row it gives back is not looked at here
  async function writtenBy(code: string, change: Parameters<ReturnType<typeof createSupplierSettingsService>["save"]>[1]) {
    const writes: Written[] = [];
    const db = {
      source: { findFirst: () => Promise.resolve({ id: 5 }) },
      sourceSettings: {
        upsert: ({ create, update }: Written) => {
          writes.push({ create, update });
          return Promise.resolve({ ...create, updatedBy: { login: "boss" } });
        },
      },
    } as unknown as PrismaClient;
    await createSupplierSettingsService(db).save(code, change, 3);
    expect(writes).toHaveLength(1);
    return writes[0];
  }

  // Acceptance 2026-12-31: a note saved from a card left open took off another admin's pause, hour, days and discount
  it("writes only what changed over a row there is", async () => {
    const written = await writtenBy("axpol", { notes: "x" });
    expect(written?.update).toEqual({ notes: "x", updatedAt: expect.any(Date) as Date, updatedById: 3 });
  });

  it("gives a supplier not set up what its card showed beside the change", async () => {
    const written = await writtenBy("axpol", { isPaused: false });
    expect(written?.create).toMatchObject({
      sourceId: 5, isPaused: false, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 1, discountPercent: 25, notes: null, updatedById: 3,
    });
    expect((await writtenBy("midocean", { importHour: 4 }))?.create).toMatchObject({ isPaused: true, importHour: 4, discountPercent: null });
  });
});

describe("settingsView", () => {
  it("shows a supplier not set up as paused every day at the night run's hour, with the code's discount", () => {
    expect(settingsView("axpol", null)).toMatchObject({
      isSetUp: false, isPaused: true, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 1, discountPercent: 25,
      defaultDiscountPercent: 25,
    });
    expect(settingsView("midocean", null)).toMatchObject({ discountPercent: null, defaultDiscountPercent: null });
  });

  it("names who saved, and no time for a row the migration made", () => {
    const row = {
      isPaused: false, weekdays: [1], importHour: 7, discountPercent: 40, notes: null,
      updatedAt: new Date("2026-11-29T10:00:00Z"),
    };
    expect(settingsView("bluecollection", { ...row, updatedById: 3, updatedBy: { login: "olena" } })).toMatchObject({
      isSetUp: true, importHour: 7, discountPercent: 40, defaultDiscountPercent: 45, updatedAt: "2026-11-29T10:00:00.000Z", updatedBy: "olena",
    });
    expect(settingsView("bluecollection", { ...row, updatedById: null, updatedBy: null })).toMatchObject({
      updatedAt: null, updatedBy: null,
    });
  });
});
