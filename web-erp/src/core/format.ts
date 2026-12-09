// What a result card and the filters compute from the API's data, apart from the words they show (text.ts)
import {
  type CategoryFilter, type CategoryName, type ConditionMatch, type Conditions, type FactFilters, type Grade, type GradeBody, type Match,
  type ModelLink, OFFER_KINDS, type OfferKind, type ResultVariant, type SearchFilters, type SearchResult,
  type SharedGroupOption, type SourceScope,
} from "./api";
import { supplierCategoriesOf } from "./supplier-categories";
import type { Language } from "@/lib/i18n";

// The API's bound for filters.minStock (src/search/request.ts)
export const MAX_MIN_STOCK = 10_000_000;
// A search always asks for the API's most (src/search/request.ts, MAX_LIMIT), and the screen cuts it: another count
// is no new paid search and keeps the order
export const MAX_RESULTS = 100;
const RESULT_COUNTS = [12, 24, 48];
export const DEFAULT_RESULT_COUNT = 24;
const WHOLE_NUMBER = /^\d+$/;
// numeric(12,4) as the server writes it
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

export interface PriceSpan {
  currency: string;
  min: number;
  max: number;
  // From how many pieces the prices hold, the fewest and the most among the variants
  quantity: { min: number; max: number };
}

interface VariantSummary {
  count: number;
  colors: string[];
  // The sum over the variants with a known stock; null when none has one
  stock: number | null;
  // Some variant has no stock known, so the sum is short of the model's
  hasUnknownStock: boolean;
  // One span per currency, in the order the variants give them
  prices: PriceSpan[];
  // The supplier's marks, promotion first, each with whether only some variants have it
  offers: OfferSpan[];
}

export interface OfferSpan {
  kind: OfferKind;
  isPartial: boolean;
}

// A supplier's category path on one line of a card: a level that repeats the one above it says nothing new
// ("Drinkware > Cups > Cups"), the filters keep the path whole
export function categoryLine(category: string[]): string {
  return category.filter((level, index) => level.toLowerCase() !== category[index - 1]?.toLowerCase()).join(" > ");
}

// A price's amount as a number, or null for anything but a decimal (Number("") would be 0)
export function amountOf(text: string): number | null {
  return DECIMAL.test(text) ? Number(text) : null;
}

// One span per currency of the prices, in the order they come; a price that is not a number is left out
export function priceSpans(prices: (ResultVariant["price"])[]): PriceSpan[] {
  const spans = new Map<string, PriceSpan>();
  for (const price of prices) {
    const amount = price ? amountOf(price.amount) : null;
    if (!price || amount === null) continue;
    const span = spans.get(price.currency);
    if (span) {
      span.min = Math.min(span.min, amount);
      span.max = Math.max(span.max, amount);
      span.quantity.min = Math.min(span.quantity.min, price.minQuantity);
      span.quantity.max = Math.max(span.quantity.max, price.minQuantity);
    } else {
      const quantity = { min: price.minQuantity, max: price.minQuantity };
      spans.set(price.currency, { currency: price.currency, min: amount, max: amount, quantity });
    }
  }
  return [...spans.values()];
}

export function variantSummary(variants: ResultVariant[]): VariantSummary {
  const colors = [...new Set(variants.flatMap((variant) => (variant.color ? [variant.color] : [])))];
  const stocks = variants.flatMap((variant) => (variant.inStock === null ? [] : [variant.inStock]));
  return {
    count: variants.length,
    colors,
    stock: stocks.length ? stocks.reduce((sum, stock) => sum + stock, 0) : null,
    hasUnknownStock: stocks.length > 0 && stocks.length < variants.length,
    prices: priceSpans(variants.map((variant) => variant.price)),
    offers: OFFER_KINDS.flatMap((kind) => {
      const count = variants.filter((variant) => variant.offer === kind).length;
      return count ? [{ kind, isPartial: count < variants.length }] : [];
    }),
  };
}

export interface SharedCategoryEntry {
  name: string;
  models: number;
}

// A shared category's name in the interface's language; one the list has no name in yet, or an empty one, reads Ukrainian
export function categoryName(name: CategoryName, language: Language): string {
  return (language === "uk" ? "" : name[language]) || name.uk;
}

// Every shared category and group by its code: its name in the interface's language and how many active models it has
export function sharedCategoryIndex(groups: SharedGroupOption[], language: Language): Map<string, SharedCategoryEntry> {
  return new Map(groups.flatMap((group) => [group, ...group.categories])
    .map((entry) => [entry.code, { name: categoryName(entry.name, language), models: entry.models }]));
}

// The filters as the form holds them (Filters.tsx): an empty list or field is no filter
export interface FilterState {
  // The search's: whose models; the catalogue keeps its own beside its form (catalog-query.ts)
  scope?: SourceScope;
  sources: string[];
  // Nodes of the one chosen supplier's own tree (supplier-categories.ts)
  supplierCategories: CategoryFilter[];
  sharedCategories: string[];
  minStock: string;
  // The supplier's marks: a model with a variant of one of them (the catalogue keeps its own beside its form)
  offers: OfferKind[];
  model: string;
  facts: FactFilters;
}

// A field of pieces: empty is none; anything but a whole number from 1 to max is invalid
export function parseWholeNumber(value: string, max: number): number | undefined | "invalid" {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!WHOLE_NUMBER.test(trimmed)) return "invalid";
  const number = Number(trimmed);
  return number >= 1 && number <= max ? number : "invalid";
}

// The minimum stock field, up to the API's bound
export function parseMinStock(value: string): number | undefined | "invalid" {
  return parseWholeNumber(value, MAX_MIN_STOCK);
}

// The API refuses an empty list (400), so a filter not set is left out
export function apiFilters(form: FilterState, minStock: number | undefined): SearchFilters {
  const categories = supplierCategoriesOf(form);
  return {
    // The suppliers' when left out, so a search of theirs is sent as before stage 8b
    ...(form.scope && form.scope !== "suppliers" ? { scope: form.scope } : {}),
    ...(form.sources.length ? { sources: form.sources } : {}),
    ...(categories.length ? { categories } : {}),
    ...(form.sharedCategories.length ? { sharedCategories: form.sharedCategories } : {}),
    ...(minStock === undefined ? {} : { minStock }),
    ...(form.offers.length ? { offers: form.offers } : {}),
    ...form.facts,
  };
}

// A number said exactly is a size a catalogue rounds: the filter takes it with the room the search gives it
// (src/search/conditions.ts, NEAR_SHARE)
const VOLUME_ROOM = 0.1;
const SIZE_ROOM = 0.2;

function roomAround(value: number, room: number): { min: number; max: number } {
  return { min: Math.round(value * (1 - room) * 10) / 10, max: Math.round(value * (1 + room) * 10) / 10 };
}

function volumeFilter({ min, max }: NonNullable<Conditions["volumeMl"]>): NonNullable<FactFilters["volumeMl"]> {
  if (min !== null && min === max) return roomAround(min, VOLUME_ROOM);
  return { ...(min === null ? {} : { min }), ...(max === null ? {} : { max }) };
}

function sizeFilter({ min, max }: NonNullable<Conditions["sizeCm"]>): NonNullable<FactFilters["sizeCm"]> {
  const isExact = min.length > 0 && min.join() === max.join();
  const lower = isExact ? min.map((side) => roomAround(side, SIZE_ROOM).min) : min;
  const upper = isExact ? max.map((side) => roomAround(side, SIZE_ROOM).max) : max;
  return { ...(lower.length ? { min: lower } : {}), ...(upper.length ? { max: upper } : {}) };
}

export type FactKey = keyof FactFilters;

// Every key of FactFilters, in the order the filters show them: a key added there and not here fails to compile, so
// a fact the filters hold always shows as a chip
const FACT_KEYS: Record<FactKey, true> = { volumeMl: true, materials: true, sizeCm: true };

export function isFactKey(key: string): key is FactKey {
  return Object.hasOwn(FACT_KEYS, key);
}

// The facts the filters hold
export function factKeysOf(facts: FactFilters): FactKey[] {
  return Object.keys(FACT_KEYS).filter(isFactKey).filter((key) => facts[key] !== undefined);
}

// One filter per condition of the query, to apply on their own
export function factChoices({ volumeMl, materials, sizeCm }: Conditions): FactFilters[] {
  return [
    ...(volumeMl ? [{ volumeMl: volumeFilter(volumeMl) }] : []),
    ...(materials.length ? [{ materials }] : []),
    ...(sizeCm ? [{ sizeCm: sizeFilter(sizeCm) }] : []),
  ];
}

export type MatchKey = keyof ConditionMatch;

const MATCH_KEYS: MatchKey[] = ["volumeMl", "materials", "sizeCm", "printTechniques", "sheets", "gsm"];

// What a card says, in one order on every card: only the conditions the query asks
export function askedMatches(match: ConditionMatch): { key: MatchKey; value: Match }[] {
  return MATCH_KEYS.flatMap((key) => {
    const value = match[key];
    return value ? [{ key, value }] : [];
  });
}

// How many results a manager may keep on screen, up to what the search found
export function countChoices(found: number): number[] {
  return [...RESULT_COUNTS.filter((count) => count < found), found];
}

export function isFactApplied(applied: FactFilters, choice: FactFilters): boolean {
  return factKeysOf(choice).every((key) => JSON.stringify(applied[key]) === JSON.stringify(choice[key]));
}

export function withoutFact(facts: FactFilters, key: FactKey): FactFilters {
  return Object.fromEntries(Object.entries(facts).filter(([each]) => each !== key));
}

// The search a grade belongs to, as it was made
export interface GradedSearch {
  text: string;
  hasPhoto: boolean;
  model: string;
  filters: SearchFilters;
}

// A grade with what the search said of the model: the server's journal of searches keeps a search for 90 days only
export function gradeBody(grade: Grade, search: GradedSearch, result: SearchResult): GradeBody {
  return {
    grade,
    ...(search.text ? { text: search.text } : {}),
    hasPhoto: search.hasPhoto,
    model: search.model,
    filters: search.filters,
    rank: result.rank,
    confidencePercent: result.confidence?.percent ?? null,
    lists: result.lists,
    conditionMatch: result.conditionMatch,
    matchedCode: result.matchedCode,
  };
}

export function withGrade(grades: ReadonlyMap<number, Grade>, modelId: number, grade: Grade | null): ReadonlyMap<number, Grade> {
  const next = new Map(grades);
  if (grade) next.set(modelId, grade);
  else next.delete(modelId);
  return next;
}

export function linksByModel(links: ModelLink[]): Map<number, ModelLink[]> {
  const byModel = new Map<number, ModelLink[]>();
  for (const link of links) byModel.set(link.modelId, [...byModel.get(link.modelId) ?? [], link]);
  return byModel;
}

const isSameLink = (one: ModelLink, other: ModelLink | undefined) => other !== undefined
  && one.ownProductId === other.ownProductId && one.ownProductName === other.ownProductName && one.type === other.type;

// The links read again, with the list of every model whose links did not change kept from before: a result card draws
// again only for a new list (web-erp/src/search/ResultCard.tsx)
export function keptLinks(
  previous: ReadonlyMap<number, ModelLink[]>, next: ReadonlyMap<number, ModelLink[]>,
): Map<number, ModelLink[]> {
  const kept = new Map<number, ModelLink[]>();
  for (const [modelId, links] of next) {
    const before = previous.get(modelId);
    const isSame = before !== undefined && before.length === links.length && links.every((link, index) => isSameLink(link, before[index]));
    kept.set(modelId, isSame ? before : links);
  }
  return kept;
}

// Makito gives its photos only with a token, which the browser never gets, Macma and Easy Gifts inside a ZIP archive,
// and Easy Gifts the rest behind a login: the server passes them on (src/photos/routes.ts). Every other photo is shown
// from its supplier's address.
const PROXIED_PHOTOS: readonly (readonly [string, string])[] = [
  ["https://apis.makito.es/catalog/assets/", "/api/photos/makito/"],
  ["https://data.promotray.de/", "/api/photos/promotray/"],
  ["https://interface.easygifts.de/images/", "/api/photos/easygifts/"],
];

export function photoSrc(url: string): string {
  const proxied = PROXIED_PHOTOS.find(([origin]) => url.startsWith(origin));
  return proxied ? `${proxied[1]}${url.slice(proxied[0].length)}` : url;
}
