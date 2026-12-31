import { describe, expect, it } from "vitest";
import {
  draftOf, hasDiscount, invalidSettingsFields, openEdits, settingsChangeOf, settingsInputOf, toggledDay,
} from "./supplier-settings";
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

describe("settingsChangeOf", () => {
  // Acceptance 2026-12-31: a note saved from a card left open took off another admin's pause, hour, days and discount
  it("sends the note alone when only the note was typed", () => {
    expect(settingsChangeOf(settings(), { notes: " Знижка від 100 шт. " })).toEqual({ notes: "Знижка від 100 шт." });
  });

  it("sends each changed setting as the API takes it", () => {
    expect(settingsChangeOf(settings(), { isPaused: true, weekdays: [1], importHour: 9, discount: " 30 " }))
      .toEqual({ isPaused: true, weekdays: [1], importHour: 9, discountPercent: 30 });
    expect(settingsChangeOf(settings({ notes: "old" }), { notes: "  " })).toEqual({ notes: null });
  });

  it("sends nothing that is as the card says it, whatever the spaces and the order of the days", () => {
    expect(settingsChangeOf(settings(), {})).toEqual({});
    expect(settingsChangeOf(settings({ notes: "old" }), { notes: "old ", discount: "25 ", weekdays: [1, 5] })).toEqual({});
  });

  it("never sends a discount of a supplier that takes none", () => {
    expect(settingsChangeOf(settings({ discountPercent: null, defaultDiscountPercent: null }), { importHour: 3 })).toEqual({ importHour: 3 });
  });
});

describe("openEdits", () => {
  it("lets go of a field put back as it was, so another admin's later change of it shows", () => {
    expect(openEdits(settings(), { isPaused: false, weekdays: [1, 5], importHour: 9 })).toEqual({ importHour: 9 });
  });

  it("keeps a field put back while its save was going, over the answer of that save", () => {
    const saved = settings({ isPaused: true });
    expect(settingsChangeOf(saved, openEdits(saved, { isPaused: false }))).toEqual({ isPaused: false });
  });

  it("keeps what was typed over a card read again with other settings", () => {
    const readAgain = settings({ isPaused: true, importHour: 9, notes: "theirs" });
    const edits = openEdits(readAgain, { notes: "mine" });
    expect({ ...draftOf(readAgain), ...edits }).toMatchObject({ isPaused: true, importHour: 9, notes: "mine" });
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
