// The report of quality by variant (stage 2a, docs/roadmap.md; README «Тест якості пошуку»): for each set of search
// settings the journal kept, where the first model a manager graded exact stood in the searches graded at all: first, in
// the top 3, in the top 10. Searches of before the settings (settings null) are not read. Not a blind test: a manager
// grades what the search showed. Beside the places, how many of a variant's answers may have been incomplete (owner's
// decision 2026-12-09, docs/decisions.md): the places count them as any other. Pure: the reads and the printing are in
// scripts/settings-quality.ts.
import {
  BEFORE_ADDED_SETTINGS, changedSettings, CODE_DEFAULT_SETTINGS, mergeSettings, type SearchSettings, type SettingKey, SETTING_KEYS,
  storedSettings,
} from "./settings.js";

const TOP_FEW = 3;
const TOP_MANY = 10;
const PERCENT = 100;

export const SEARCH_KINDS = ["all", "photo", "photo-text", "text"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

// One journal row: its settings as the column holds them, its inputs, its grades
export interface JournalSearch {
  settings: unknown;
  hasPhoto: boolean;
  hasText: boolean;
  // Grades of any kind the search got
  grades: number;
  // The place of the first model graded exact; null: none was
  firstExactRank: number | null;
  // As the journal kept the answer (search_journal.is_complete): false, a list stopped short or was left out; null: a
  // search of before the mark
  isComplete: boolean | null;
  // A timeout left a list out of the answer (search_journal.left_out_lists)
  hasLeftOutList: boolean;
}

export interface Places {
  searches: number;
  graded: number;
  first: number;
  topFew: number;
  topMany: number;
  below: number;
  noExact: number;
}

// The answers that may be incomplete among a variant's searches the journal marked; a search of before the mark is in
// none of these counts
export interface IncompleteAnswers {
  marked: number;
  incomplete: number;
  incompleteGraded: number;
  // Of the incomplete: a timeout left a list out
  leftOut: number;
  leftOutGraded: number;
}

export interface VariantQuality {
  settings: SearchSettings;
  // The settings that differ from the code's defaults: the search of before the switches has none
  changed: SettingKey[];
  places: Record<SearchKind, Places>;
  incomplete: IncompleteAnswers;
}

function kindOf({ hasPhoto, hasText }: JournalSearch): Exclude<SearchKind, "all"> {
  if (hasPhoto) return hasText ? "photo-text" : "photo";
  return "text";
}

function noPlaces(): Places {
  return { searches: 0, graded: 0, first: 0, topFew: 0, topMany: 0, below: 0, noExact: 0 };
}

function addTo(places: Places, { grades, firstExactRank }: JournalSearch): void {
  places.searches += 1;
  if (!grades) return;
  places.graded += 1;
  if (firstExactRank === null) places.noExact += 1;
  else if (firstExactRank > TOP_MANY) places.below += 1;
  else {
    places.topMany += 1;
    if (firstExactRank <= TOP_FEW) places.topFew += 1;
    if (firstExactRank === 1) places.first += 1;
  }
}

// An answer without a list is incomplete whatever its row says: the database does not hold the two columns to each
// other (migration search_journal_complete)
function addAnswer(answers: IncompleteAnswers, { isComplete, hasLeftOutList, grades }: JournalSearch): void {
  if (isComplete === null) return;
  answers.marked += 1;
  if (isComplete && !hasLeftOutList) return;
  answers.incomplete += 1;
  if (grades) answers.incompleteGraded += 1;
  if (!hasLeftOutList) return;
  answers.leftOut += 1;
  if (grades) answers.leftOutGraded += 1;
}

// A row's settings over the code's defaults, so a key a later release added reads as the search ran before it: its
// default, or the value of BEFORE_ADDED_SETTINGS where the default changed the search
function fullSettings(json: unknown): SearchSettings {
  return mergeSettings(CODE_DEFAULT_SETTINGS, BEFORE_ADDED_SETTINGS, storedSettings(json).settings);
}

// The variants with the most graded searches first
export function qualityByVariant(searches: JournalSearch[]): VariantQuality[] {
  const variants = new Map<string, VariantQuality>();
  for (const search of searches) {
    const settings = fullSettings(search.settings);
    const key = JSON.stringify(SETTING_KEYS.map((name) => settings[name]));
    let variant = variants.get(key);
    if (!variant) {
      const places = Object.fromEntries(SEARCH_KINDS.map((kind) => [kind, noPlaces()])) as Record<SearchKind, Places>;
      const incomplete = { marked: 0, incomplete: 0, incompleteGraded: 0, leftOut: 0, leftOutGraded: 0 };
      variant = { settings, changed: changedSettings(settings, CODE_DEFAULT_SETTINGS), places, incomplete };
      variants.set(key, variant);
    }
    addTo(variant.places.all, search);
    addTo(variant.places[kindOf(search)], search);
    addAnswer(variant.incomplete, search);
  }
  return [...variants.values()].sort((left, right) => right.places.all.graded - left.places.all.graded);
}

function share(count: number, of: number): string {
  return `${count} (${of ? Math.round((count / of) * PERCENT) : 0}%)`;
}

function placesLine(kind: SearchKind, places: Places): string {
  const { graded } = places;
  return `  ${kind}: ${graded} graded of ${places.searches} searches; the first exact first ${share(places.first, graded)},`
    + ` in the top ${TOP_FEW} ${share(places.topFew, graded)}, in the top ${TOP_MANY} ${share(places.topMany, graded)},`
    + ` below ${places.below}, no exact ${places.noExact}`;
}

function answersLine({ marked, incomplete, incompleteGraded, leftOut, leftOutGraded }: IncompleteAnswers): string {
  if (!marked) return "  incomplete answers: not known, the searches are of before the mark";
  return `  incomplete answers: ${incomplete} of ${marked} marked searches, ${incompleteGraded} of them graded;`
    + ` without a list ${leftOut}, ${leftOutGraded} of them graded`;
}

export function qualityLines(variants: VariantQuality[]): string[] {
  return variants.flatMap((variant, index) => {
    const label = variant.changed.length
      ? variant.changed.map((key) => `${key} ${String(variant.settings[key])}`).join(", ")
      : "the code's defaults";
    const kinds = SEARCH_KINDS.filter((kind) => kind === "all" || variant.places[kind].searches > 0);
    return [`variant ${index + 1}: ${label}`, ...kinds.map((kind) => placesLine(kind, variant.places[kind])),
      answersLine(variant.incomplete)];
  });
}
