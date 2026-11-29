import { describe, expect, it } from "vitest";
import { nightlyPlan, parseSettings, SettingsInputError, settingsView, type SourceSchedule, weekdayIn } from "./settings.js";

const schedule = (patch: Partial<SourceSchedule> = {}): SourceSchedule =>
  ({ isPaused: false, weekdays: [1, 2, 3, 4, 5, 6, 7], discountPercent: null, ...patch });

describe("weekdayIn", () => {
  // The cron starts at 01:17 Kyiv time, which is the evening before in UTC: the night is Kyiv's day
  it("reads the day in Kyiv, not in UTC", () => {
    expect(weekdayIn(new Date("2026-11-29T23:17:00Z"))).toBe(1);
    expect(weekdayIn(new Date("2026-11-29T21:00:00Z"))).toBe(7);
    expect(weekdayIn(new Date("2026-07-05T22:17:00Z"))).toBe(1);
    expect(weekdayIn(new Date("2026-11-29T23:17:00Z"), "UTC")).toBe(7);
  });
});

describe("nightlyPlan", () => {
  it("reads in the registry's order those set up, not paused and with the day among theirs", () => {
    const schedules = new Map([
      ["axpol", schedule()], ["makito", schedule({ isPaused: true })], ["midocean", schedule({ weekdays: [1, 4] })],
      ["inspirion", schedule({ weekdays: [2] })],
    ]);
    expect(nightlyPlan(["axpol", "midocean", "inspirion", "makito", "anda"], schedules, 1)).toEqual({
      due: ["axpol", "midocean"],
      skipped: [
        { code: "inspirion", reason: "not today" }, { code: "makito", reason: "paused" }, { code: "anda", reason: "not set up" },
      ],
    });
  });

  it("leaves a paused supplier out on its days too", () => {
    expect(nightlyPlan(["axpol"], new Map([["axpol", schedule({ isPaused: true, weekdays: [3] })]]), 3).due).toEqual([]);
  });

  it("takes any day for a probe, still without the paused and the new", () => {
    const schedules = new Map([["axpol", schedule({ weekdays: [2] })], ["makito", schedule({ isPaused: true })]]);
    expect(nightlyPlan(["axpol", "makito", "anda"], schedules, null)).toEqual({
      due: ["axpol"], skipped: [{ code: "makito", reason: "paused" }, { code: "anda", reason: "not set up" }],
    });
  });
});

describe("parseSettings", () => {
  const body = { isPaused: false, weekdays: [5, 1, 5], discountPercent: 30, notes: "  account says 40%  " };

  it("sorts the days without repeats and trims the notes", () => {
    expect(parseSettings("axpol", body)).toEqual({ isPaused: false, weekdays: [1, 5], discountPercent: 30, notes: "account says 40%" });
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
});

describe("settingsView", () => {
  it("shows a supplier not set up as paused every day, with the code's discount", () => {
    expect(settingsView("axpol", null)).toMatchObject({
      isSetUp: false, isPaused: true, weekdays: [1, 2, 3, 4, 5, 6, 7], discountPercent: 25, defaultDiscountPercent: 25,
    });
    expect(settingsView("midocean", null)).toMatchObject({ discountPercent: null, defaultDiscountPercent: null });
  });

  it("names who saved, and no time for a row the migration made", () => {
    const row = {
      isPaused: false, weekdays: [1], discountPercent: 40, notes: null, updatedAt: new Date("2026-11-29T10:00:00Z"),
    };
    expect(settingsView("bluecollection", { ...row, updatedById: 3, updatedBy: { login: "olena" } })).toMatchObject({
      isSetUp: true, discountPercent: 40, defaultDiscountPercent: 45, updatedAt: "2026-11-29T10:00:00.000Z", updatedBy: "olena",
    });
    expect(settingsView("bluecollection", { ...row, updatedById: null, updatedBy: null })).toMatchObject({
      updatedAt: null, updatedBy: null,
    });
  });
});
