// The supplier card's settings form (suppliers/SupplierSettingsForm.tsx): its fields as typed, what the API refuses and
// the body of the save (src/suppliers/settings.ts and settings-routes.ts check the same bounds). Pure.
import type { SettingsInput, SupplierSettings } from "./suppliers-api";

// The API's bounds (src/suppliers/settings.ts)
export const MAX_NOTES_CHARS = 2000;
// The hours of a day, Kyiv's, the import may start at
export const IMPORT_HOURS: readonly number[] = Array.from({ length: 24 }, (_, hour) => hour);
const DISCOUNT = /^\d{1,2}$/;

export interface SettingsDraft {
  isPaused: boolean;
  // ISO days, Monday 1, in order
  weekdays: number[];
  importHour: number;
  // As typed; only a supplier with a discount of ours has the field
  discount: string;
  notes: string;
}

export type SettingsField = "weekdays" | "discount";

export function draftOf(settings: SupplierSettings): SettingsDraft {
  return {
    isPaused: settings.isPaused,
    weekdays: [...settings.weekdays].sort((a, b) => a - b),
    importHour: settings.importHour,
    discount: settings.discountPercent === null ? "" : String(settings.discountPercent),
    notes: settings.notes ?? "",
  };
}

export function toggledDay(weekdays: number[], day: number, isChecked: boolean): number[] {
  const others = weekdays.filter((each) => each !== day);
  return (isChecked ? [...others, day] : others).sort((a, b) => a - b);
}

// A supplier takes a discount of ours when the code gives it one (Axpol, Blue Collection)
export function hasDiscount(settings: SupplierSettings): boolean {
  return settings.defaultDiscountPercent !== null;
}

// The fields the API would refuse, said beside each; the notes field holds no more than the API takes
export function invalidSettingsFields(draft: SettingsDraft, isDiscounted: boolean): SettingsField[] {
  return [
    ...(draft.weekdays.length ? [] : ["weekdays" as const]),
    ...(isDiscounted && !DISCOUNT.test(draft.discount.trim()) ? ["discount" as const] : []),
  ];
}

// The body of PUT /api/admin/suppliers/:code/settings from a draft with no field refused
export function settingsInputOf(draft: SettingsDraft, isDiscounted: boolean): SettingsInput {
  const notes = draft.notes.trim();
  return {
    isPaused: draft.isPaused,
    weekdays: draft.weekdays,
    importHour: draft.importHour,
    discountPercent: isDiscounted ? Number(draft.discount.trim()) : null,
    notes: notes ? notes : null,
  };
}
