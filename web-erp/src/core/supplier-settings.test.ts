import { describe, expect, it } from "vitest";
import { draftOf, hasDiscount, invalidSettingsFields, settingsInputOf, toggledDay } from "./supplier-settings";
import type { SupplierSettings } from "./suppliers-api";

const settings = (patch: Partial<SupplierSettings> = {}): SupplierSettings => ({
  isSetUp: true, isPaused: false, weekdays: [5, 1], importHour: 7, discountPercent: 25, defaultDiscountPercent: 25, notes: null,
  updatedAt: null, updatedBy: null, ...patch,
});

describe("draftOf and settingsInputOf", () => {
  it("puts the days in order and sends back what was typed, an empty note as none", () => {
    const draft = draftOf(settings());
    expect(draft).toEqual({ isPaused: false, weekdays: [1, 5], importHour: 7, discount: "25", notes: "" });
    expect(settingsInputOf({ ...draft, importHour: 0, discount: " 30 ", notes: "  " }, true))
      .toEqual({ isPaused: false, weekdays: [1, 5], importHour: 0, discountPercent: 30, notes: null });
    expect(settingsInputOf({ ...draft, notes: " Знижка лише від 100 шт. " }, true).notes).toBe("Знижка лише від 100 шт.");
  });

  it("sends no discount for a supplier that takes none", () => {
    const own = settings({ discountPercent: null, defaultDiscountPercent: null });
    expect(hasDiscount(own)).toBe(false);
    expect(settingsInputOf(draftOf(own), false).discountPercent).toBeNull();
  });
});

describe("invalidSettingsFields", () => {
  it("wants a day and a whole discount from 0 to 99", () => {
    const draft = draftOf(settings());
    expect(invalidSettingsFields(draft, true)).toEqual([]);
    expect(invalidSettingsFields({ ...draft, weekdays: [] }, true)).toEqual(["weekdays"]);
    for (const discount of ["", "100", "2.5", "-1", "x"]) {
      expect(invalidSettingsFields({ ...draft, discount }, true)).toEqual(["discount"]);
    }
    expect(invalidSettingsFields({ ...draft, discount: "0" }, true)).toEqual([]);
    expect(invalidSettingsFields({ ...draft, discount: "" }, false)).toEqual([]);
  });
});

describe("toggledDay", () => {
  it("adds and takes away a day, keeping the order", () => {
    expect(toggledDay([1, 5], 3, true)).toEqual([1, 3, 5]);
    expect(toggledDay([1, 3, 5], 3, false)).toEqual([1, 5]);
    expect(toggledDay([1, 5], 5, true)).toEqual([1, 5]);
  });
});
