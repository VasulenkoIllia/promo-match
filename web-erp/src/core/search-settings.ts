// The search settings (src/search/settings.ts, docs/integrations.md, «Налаштування пошуку»): the shapes copied rather
// than imported, as in api.ts, and what the screens make of them. Pure.

export type PhotoOrder = "auto" | "mixed" | "photo-heavier" | "photo-decides";
export type PhotoText = "separate" | "refine";
export type LiftLevel = "off" | "weak" | "strong";

export interface SearchSettings {
  photoOrder: PhotoOrder;
  photoText: PhotoText;
  isAllModelPhotos: boolean;
  hasImageTextList: boolean;
  hasTextPhotoList: boolean;
  hasTextTextList: boolean;
  isNameMatch: boolean;
  isParseQuery: boolean;
  isConditionPass: boolean;
  isFeatureCheck: boolean;
  colorLift: LiftLevel;
  categoryLift: LiftLevel;
  isOtherTypeSink: boolean;
  isExclusionSink: boolean;
}

export type SettingKey = keyof SearchSettings;

// The settings in the order of the screens, with the values a choice offers; a switch has none
export const SETTING_CHOICES: { [Key in SettingKey]: SearchSettings[Key] extends boolean ? null : SearchSettings[Key][] } = {
  photoOrder: ["auto", "mixed", "photo-heavier", "photo-decides"],
  photoText: ["separate", "refine"],
  isAllModelPhotos: null,
  hasImageTextList: null,
  hasTextPhotoList: null,
  hasTextTextList: null,
  isNameMatch: null,
  isParseQuery: null,
  isConditionPass: null,
  isFeatureCheck: null,
  colorLift: ["off", "weak", "strong"],
  categoryLift: ["off", "weak", "strong"],
  isOtherTypeSink: null,
  isExclusionSink: null,
};

export const SETTING_KEYS = Object.keys(SETTING_CHOICES) as SettingKey[];

// The one setting the search screen lets a search change for itself (owner's decision 2026-12-01): a product its 3 photos
// do not find may be found by all of them. Every other is the admin's page's alone.
export const SCREEN_SETTING: SettingKey = "isAllModelPhotos";

// GET /api/search/settings, and the answer of a save
export interface SettingsAnswer {
  // Every search's, unless a user changes them for one
  defaults: SearchSettings;
  // The search of before the switches
  codeDefaults: SearchSettings;
  // ISO time; null: the admin has not saved any
  updatedAt: string | null;
}

export function changedKeys(value: SearchSettings, defaults: SearchSettings): SettingKey[] {
  return SETTING_KEYS.filter((key) => value[key] !== defaults[key]);
}

// What a search sends of its settings: only those a user changed, so the server's defaults hold for the rest
export function overridesOf(value: SearchSettings, defaults: SearchSettings): Partial<SearchSettings> {
  return Object.fromEntries(changedKeys(value, defaults).map((key) => [key, value[key]]));
}

// A search by text alone needs a text list: the server refuses one with both off (400), unless a code in it finds a model
export function hasNoListFor(value: SearchSettings, hasPhoto: boolean): boolean {
  return !hasPhoto && !value.hasTextPhotoList && !value.hasTextTextList;
}
