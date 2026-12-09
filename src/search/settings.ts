// The search settings (owner's decision of 2026-11-23, docs/decisions.md, «налаштування пошуку перемикачами»): the rules
// that move the order of the results, as switches anyone can read, rather than constants in the code. The admin sets the
// defaults for everyone (src/search/settings-store.ts), any user may change them for one search, and the journal keeps
// the settings of each search. A setting holds a level, not a number: the numbers of each level live here, and the
// defaults give the very search there was before the switches, but for a rule the owner had on from its release
// (isNameMatch). None of them knows a source. Pure.
import { DEFAULT_CATEGORY_LIFT } from "./category-word.js";
import { CONDITION_PASS, type ConditionPass } from "./condition-pass.js";
import type { ListName } from "./rank.js";
import { DEFAULT_TUNING, type SearchTuning } from "./tuning.js";

const PHOTO_ORDERS = ["auto", "mixed", "photo-heavier", "photo-decides"] as const;
export type PhotoOrder = (typeof PHOTO_ORDERS)[number];
const PHOTO_TEXTS = ["separate", "refine"] as const;
export type PhotoText = (typeof PHOTO_TEXTS)[number];
const LIFT_LEVELS = ["off", "weak", "strong"] as const;
export type LiftLevel = (typeof LIFT_LEVELS)[number];
const BOOLEANS = [false, true] as const;

export interface SearchSettings {
  // «Порядок, коли є фото»: the weight of the photo-to-photo list in the fusion; «Авто» picks it by the query (photoWeightOf)
  photoOrder: PhotoOrder;
  // «Текст поруч із фото» (stage 5, owner's decision 2026-11-24): a query of its own, as before, or details of the
  // photo's product, which order only what the photo found (src/search/search.ts, refineByPhoto)
  photoText: PhotoText;
  // «Усі фото товару»: the photo lists read every photo of a model rather than its 3 (owner's decision 2026-11-24)
  isAllModelPhotos: boolean;
  // The lists beside it: the reference photo against the model texts, the text against the photos and the texts
  hasImageTextList: boolean;
  hasTextPhotoList: boolean;
  hasTextTextList: boolean;
  // «Спершу товари з назвою із запиту» (owner's decision 2026-12-09): the models whose names hold the text's rare words go
  // first, as a code's (src/search/name-match.ts)
  isNameMatch: boolean;
  // Claude reads the text first (src/search/query-parse.ts)
  isParseQuery: boolean;
  // The second pass over the models whose catalogue confirms what the query asks (src/search/condition-pass.ts)
  isConditionPass: boolean;
  // Claude reads the texts of the first models and puts those with every feature asked first (src/search/feature-check.ts)
  isFeatureCheck: boolean;
  // The colour the query names lifts the models that have it (src/search/traits.ts)
  colorLift: LiftLevel;
  // The category the text names lifts its models (src/search/category-word.ts and tuning.ts, textCategoryLift)
  categoryLift: LiftLevel;
  // A model of another category than the text names sinks (src/search/search.ts, sinkOtherTypes)
  isOtherTypeSink: boolean;
  // What the query rules out sinks (src/search/traits.ts)
  isExclusionSink: boolean;
}

export type SettingKey = keyof SearchSettings;

// Every value a setting takes, in the order of the screens; an unknown key or value is refused
const SETTING_VALUES = {
  photoOrder: PHOTO_ORDERS,
  photoText: PHOTO_TEXTS,
  isAllModelPhotos: BOOLEANS,
  hasImageTextList: BOOLEANS,
  hasTextPhotoList: BOOLEANS,
  hasTextTextList: BOOLEANS,
  isNameMatch: BOOLEANS,
  isParseQuery: BOOLEANS,
  isConditionPass: BOOLEANS,
  isFeatureCheck: BOOLEANS,
  colorLift: LIFT_LEVELS,
  categoryLift: LIFT_LEVELS,
  isOtherTypeSink: BOOLEANS,
  isExclusionSink: BOOLEANS,
} as const satisfies Record<SettingKey, readonly (string | boolean)[]>;

export const SETTING_KEYS = Object.keys(SETTING_VALUES) as SettingKey[];

// The settings a release took away, with the values they took: «Спершу названий колір» (owner's decision 2026-12-01), the
// screen's alone, which «Порядок показаних» does as well. The admin's row, a journal's row and the body of a screen
// loaded before the release may still hold one: it is taken and left unused, neither refused nor logged as unknown.
const RETIRED_SETTING_VALUES = { isColorFirst: BOOLEANS } as const satisfies Record<string, readonly (string | boolean)[]>;

// What a search ran with before a setting existed, where the code's default is not that: a journal's row saved before the
// name match lacks the key and ran without it (src/search/settings-quality.ts). The admin's saved row reads the code's
// default instead, as the owner wanted the rule on for everyone.
export const BEFORE_ADDED_SETTINGS: Partial<SearchSettings> = { isNameMatch: false };

// The search as it was before the switches, with the name match on (the owner's choice of 2026-12-09: on by default, a
// switch to turn it off): the admin's defaults start from here, and a setting the database does not hold falls back to it,
// so the admin's saved row of before turns it on too
export const CODE_DEFAULT_SETTINGS: SearchSettings = {
  photoOrder: "mixed",
  photoText: "separate",
  isAllModelPhotos: false,
  hasImageTextList: true,
  hasTextPhotoList: true,
  hasTextTextList: true,
  isNameMatch: true,
  isParseQuery: true,
  isConditionPass: false,
  isFeatureCheck: false,
  colorLift: "weak",
  categoryLift: "weak",
  isOtherTypeSink: false,
  isExclusionSink: true,
};

// «Фото важливіше»: a rank of the photo-to-photo list counts this many times one of another list. On the managers'
// grades of 2026-11-07 to 2026-11-23, not blind: by photo alone the pairs of exact over wrong in the right order went
// from 86.3% to 93.3%, with a text 96.5% to 96.2%; 10 lost more with a text (docs/decisions.md).
export const PHOTO_HEAVIER_WEIGHT = 5;
// «Фото вирішує»: so heavy that the other lists only order what the photo list did not find. A model one place lower in
// that list stays lower when it is first in each other list and in the condition pass's two: 10 000 × (1/(60 + r) −
// 1/(61 + r)) is over 3/61 + 2 × 0.5/61 for every r up to 288, the most models a photo list has (LIST_ROWS). The lifts
// multiply a score, so they work on this order as on the photo list alone.
export const PHOTO_DECIDES_WEIGHT = 10_000;
type FixedPhotoOrder = Exclude<PhotoOrder, "auto">;
const PHOTO_WEIGHTS: Record<FixedPhotoOrder, number> = { mixed: 1, "photo-heavier": PHOTO_HEAVIER_WEIGHT, "photo-decides": PHOTO_DECIDES_WEIGHT };
// «Авто» (owner's decision 2026-12-01): a rule by the query, not Claude's choice of an order, which a paid test of 177
// products found worse by photo alone (first place 51% against the rule's 63%) and unsteady (another choice for the same
// query in some 30%). A photo alone decides; a text beside it may ask what the photo lacks («such, but red»), so there
// the photo only weighs more.
const AUTO_PHOTO_ORDERS = { photoAlone: "photo-decides", withText: "photo-heavier" } as const satisfies
  Record<string, FixedPhotoOrder>;

// hasText: the query has a text beside its photos (or alone, where the photo list has no input and its weight none), as
// the owner put the rule: any text, one of codes alone or of a category word too (src/search/request.ts, hasQueryText)
export function photoWeightOf(order: PhotoOrder, hasText: boolean): number {
  const fixed = order === "auto" ? AUTO_PHOTO_ORDERS[hasText ? "withText" : "photoAlone"] : order;
  return PHOTO_WEIGHTS[fixed];
}

// «Слабко» is what the independent test passed (README «Незалежний тест»). «Сильно», on the same grades: 1.5 the most a
// colour or a category lifts before the pairs get worse (7 and 9 searches); a text that only names a category was not
// among them, so its 5 is a step over the 3 tested. Off for the category is the rule of category-word.ts off too: the
// text then adds its lists as any text does.
const COLOR_LIFTS: Record<LiftLevel, number | null> = { off: null, weak: DEFAULT_TUNING.colorLift, strong: 1.5 };
const TEXT_CATEGORY_LIFTS: Record<LiftLevel, number | null> = { off: null, weak: DEFAULT_TUNING.textCategoryLift, strong: 1.5 };
const CATEGORY_WORD_LIFTS: Record<LiftLevel, number | null> = { off: null, weak: DEFAULT_CATEGORY_LIFT, strong: 5 };

const SWITCHED_LISTS: [ListName, SettingKey][] = [
  ["image-text", "hasImageTextList"], ["text-photo", "hasTextPhotoList"], ["text-text", "hasTextTextList"],
];

// The body's settings for one search, and the admin's for everyone: some or all of them (JSON schema, src/app.ts lets
// no unknown field through). enum without type: a string "false" is refused, not coerced. A search takes a retired setting
// too (mergeSettings leaves it out), a live one of the same name winning; the admin's save, of a page loaded before the
// release, is refused and the page asks to reload it.
const SETTING_PROPERTIES = Object.fromEntries(SETTING_KEYS.map((key) => [key, { enum: SETTING_VALUES[key] }]));
const RETIRED_PROPERTIES = Object.fromEntries(Object.entries(RETIRED_SETTING_VALUES).map(([key, values]) => [key, { enum: values }]));
export const settingsSchema = {
  type: "object", additionalProperties: false, properties: { ...RETIRED_PROPERTIES, ...SETTING_PROPERTIES },
} as const;
export const fullSettingsSchema = {
  type: "object", additionalProperties: false, properties: SETTING_PROPERTIES, required: SETTING_KEYS,
} as const;

function isSettingValue(key: SettingKey, value: unknown): boolean {
  return (SETTING_VALUES[key] as readonly unknown[]).includes(value);
}

function isSettingKey(key: string): key is SettingKey {
  return (SETTING_KEYS as string[]).includes(key);
}

// Each layer over the one before; a key a layer leaves out (or gives as undefined) keeps the value below, and a key that is
// no setting (a retired one a search body took) is left out
export function mergeSettings(base: SearchSettings, ...layers: Partial<SearchSettings>[]): SearchSettings {
  const given = layers.map((layer) => Object.fromEntries(Object.entries(layer)
    .filter(([key, value]) => isSettingKey(key) && value !== undefined)));
  return Object.assign({ ...base }, ...given) as SearchSettings;
}

export interface StoredSettings {
  settings: Partial<SearchSettings>;
  // The keys left out: one this release does not know, or with a value it does not take (an older or a newer release
  // saved it). The code's default holds for them, and the caller logs them. A retired setting is left out unnamed.
  dropped: string[];
}

// The admin's defaults as the database keeps them, or a journal's row: JSON of any shape
export function storedSettings(json: unknown): StoredSettings {
  const settings: Partial<Record<SettingKey, unknown>> = {};
  const dropped: string[] = [];
  // The table's CHECK keeps an object there; anything else holds nothing
  const entries = typeof json === "object" && json !== null && !Array.isArray(json) ? Object.entries(json) : [];
  for (const [key, value] of entries) {
    if (isSettingKey(key) && isSettingValue(key, value)) settings[key] = value;
    else if (!Object.hasOwn(RETIRED_SETTING_VALUES, key)) dropped.push(key);
  }
  return { settings: settings as Partial<SearchSettings>, dropped };
}

// The keys whose value differs from the defaults, in the order of the screens
export function changedSettings(settings: SearchSettings, defaults: SearchSettings): SettingKey[] {
  return SETTING_KEYS.filter((key) => settings[key] !== defaults[key]);
}

// What the search does with the settings: the fields of SearchInput (src/search/request.ts)
export interface SettingsInput {
  parseQuery: boolean;
  conditionPass: ConditionPass | null;
  categoryLift?: number | null;
  tuning?: SearchTuning;
  listWeights?: Partial<Record<ListName, number>>;
  offLists?: ListName[];
  isAllPhotos?: boolean;
  isPhotoRefine?: boolean;
  isOtherTypeSink?: boolean;
  isFeatureCheck?: boolean;
  isNameMatch?: boolean;
}

function isDefaultTuning(tuning: SearchTuning): boolean {
  return (Object.keys(DEFAULT_TUNING) as (keyof SearchTuning)[]).every((key) => tuning[key] === DEFAULT_TUNING[key]);
}

// A field at the search's own default is left out, so a search with the code's defaults gets the very input it got
// before the switches, and isNameMatch. hasText: the query has a text (src/search/request.ts, hasQueryText), for «Авто».
export function settingsInput(settings: SearchSettings, hasText: boolean): SettingsInput {
  const tuning: SearchTuning = {
    textCategoryLift: TEXT_CATEGORY_LIFTS[settings.categoryLift], colorLift: COLOR_LIFTS[settings.colorLift],
    exclusionFactor: settings.isExclusionSink ? DEFAULT_TUNING.exclusionFactor : null,
  };
  const categoryLift = CATEGORY_WORD_LIFTS[settings.categoryLift];
  const photoWeight = photoWeightOf(settings.photoOrder, hasText);
  const offLists = SWITCHED_LISTS.filter(([, key]) => !settings[key]).map(([name]) => name);
  return {
    parseQuery: settings.isParseQuery,
    conditionPass: settings.isConditionPass ? CONDITION_PASS : null,
    ...(categoryLift === DEFAULT_CATEGORY_LIFT ? {} : { categoryLift }),
    ...(isDefaultTuning(tuning) ? {} : { tuning }),
    ...(photoWeight === 1 ? {} : { listWeights: { "image-photo": photoWeight } }),
    ...(offLists.length ? { offLists } : {}),
    ...(settings.isAllModelPhotos ? { isAllPhotos: true } : {}),
    ...(settings.photoText === "refine" ? { isPhotoRefine: true } : {}),
    ...(settings.isOtherTypeSink ? { isOtherTypeSink: true } : {}),
    ...(settings.isFeatureCheck ? { isFeatureCheck: true } : {}),
    ...(settings.isNameMatch ? { isNameMatch: true } : {}),
  };
}
