// What a query asks of a product's capacity, materials, size, print and price, against what the catalogue knows of a model. Vectors
// cannot do this: "over 800 ml" is near every thermo mug. It works softly, as a factor on the fused score: a model whose
// known value goes against the query falls down the list, a model the catalogue says nothing of stays where it is, so a
// gap in a feed costs no one a place. Asks nothing of the source. A hard filter is another thing: filters in
// src/search/store.ts, chosen on the screen. A card says the same in words and moves nothing (conditionMatch). Pure.
import { areRelated, isKindOf, type MaterialCode } from "../suppliers/materials.js";
import { type PrintFact, type PrintTechnique, UNCONFIRMED_PRINT } from "../suppliers/printing.js";
import type { Conditions, SizeRange, ValueRange } from "./query-parse-contract.js";
import { type FusedModel, sortFused } from "./rank.js";
import type { StoreFilters } from "./store.js";

export interface ModelFacts {
  volumeMl: number | null;
  // The first is the one the supplier lists first
  materials: MaterialCode[];
  // Longest first
  sizesCm: number[];
  // Empty: the supplier gives no print data
  printTechniques: PrintFact[];
  sheets: number | null;
  gsm: number | null;
  // The price on its card in EUR (src/search/exact-sql.ts, CARD_PRICE_EUR); null: no price, or one in another currency
  priceEur: number | null;
}

// A value this share outside the bounds is near, not against: "500 ml" and 480 ml in the catalogue. A size is looser:
// catalogues round it and may give it folded or with the packaging
const NEAR_SHARE = 0.1;
const NEAR_SHARE_OF_SIZE = 0.2;
// The exact conditions take a number as it is said, but a size with this room (owner's decision 2026-12-22): of 700
// notebooks 31 are A5 to the millimetre and 438 within it
const EXACT_SHARE_OF_SIZE = 0.1;
// numeric(7,2), as the catalogue keeps a side
const SIDE_PLACES = 100;

type Verdict = "fits" | "near" | "against";

export interface Demotion {
  // The factor on the score of a model whose value goes against a condition; 1 is no demotion. RRF's scores are close:
  // at k 60, 0.8 takes the first of two lists to about the 16th place, 0.6 to about the 41st (docs/integrations.md)
  against: number;
  // What a material listed after the first one counts as. A supplier that lists every part (lid, seal) says more than
  // one that lists the body alone, and that must not lift it over the other
  otherMaterial: Exclude<Verdict, "fits">;
  // Materials hold a query to what a buyer may only have guessed from a picture; numbers are said on purpose
  hasMaterials: boolean;
}

// Off: against 0.9 did not pass the frozen final set of 2026-10-30 (README «Незалежний тест», docs/decisions.md). The
// facts still serve the hard filters and the cards; a value below 1 needs a new frozen set first.
export const DEFAULT_DEMOTION: Demotion = { against: 1, otherMaterial: "against", hasMaterials: true };

export const NO_CONDITIONS: Conditions = { volumeMl: null, materials: [], sizeCm: null };

// What a result's card says of one condition. unknown: the catalogue does not say, which is never against
export type Match = "fits" | "unknown" | "against";

// One word per condition of a query; null: it does not ask that
export interface ConditionMatch {
  volumeMl: Match | null;
  materials: Match | null;
  sizeCm: Match | null;
  printTechniques: Match | null;
  sheets: Match | null;
  gsm: Match | null;
  priceEur: Match | null;
}

// Every condition the catalogue can confirm, in the order the cards and the exact conditions show them
export const CONDITION_KEYS = ["volumeMl", "materials", "sizeCm", "printTechniques", "sheets", "gsm", "priceEur"] as const satisfies
  readonly (keyof ConditionMatch)[];
export type ConditionKey = (typeof CONDITION_KEYS)[number];

export const NO_FACTS: ModelFacts = {
  volumeMl: null, materials: [], sizesCm: [], printTechniques: [], sheets: null, gsm: null, priceEur: null,
};

export function hasConditions({ volumeMl, materials, sizeCm, printTechniques, sheets, gsm, priceEur }: Conditions): boolean {
  return volumeMl !== null || materials.length > 0 || sizeCm !== null || Boolean(printTechniques?.length || sheets || gsm || priceEur);
}

export function isDemoting(conditions: Conditions, demotion: Demotion): boolean {
  return demotion.against < 1 && hasConditions(conditions);
}

type FactFilters = Pick<StoreFilters, "volumeMl" | "materials" | "sizeCm" | "printTechniques" | "sheets">;

function aroundBy(value: number, share: number): { min: number; max: number } {
  return { min: Math.round(value * (1 - share) * 10) / 10, max: Math.round(value * (1 + share) * 10) / 10 };
}

function volumeRoom({ min, max }: ValueRange): Partial<ValueRange> {
  if (min !== null && min === max) return aroundBy(min, NEAR_SHARE);
  return { ...(min === null ? {} : { min }), ...(max === null ? {} : { max }) };
}

function sizeRoom({ min, max }: SizeRange): Partial<SizeRange> {
  const isExact = min.length > 0 && min.join() === max.join();
  const lower = isExact ? min.map((side) => aroundBy(side, NEAR_SHARE_OF_SIZE).min) : min;
  const upper = isExact ? max.map((side) => aroundBy(side, NEAR_SHARE_OF_SIZE).max) : max;
  return { ...(lower.length ? { min: lower } : {}), ...(upper.length ? { max: upper } : {}) };
}

// A query's conditions as the hard filters take them, with the room a number said exactly gets on a card
export function conditionRoom({ volumeMl, materials, sizeCm, printTechniques, sheets }: Conditions): FactFilters {
  return {
    ...(volumeMl ? { volumeMl: volumeRoom(volumeMl) } : {}),
    ...(materials.length ? { materials } : {}),
    ...(sizeCm ? { sizeCm: sizeRoom(sizeCm) } : {}),
    ...(printTechniques?.length ? { printTechniques } : {}),
    ...(sheets ? { sheets: volumeRoom(sheets) } : {}),
  };
}

// How far a value lies outside its bounds, as a share of the bound it passed
function shareOutside(value: number, { min, max }: ValueRange): number {
  if (min && value < min) return (min - value) / min;
  if (max && value > max) return (value - max) / max;
  return 0;
}

function verdictOf(share: number, nearShare = NEAR_SHARE): Verdict {
  if (!share) return "fits";
  return share <= nearShare ? "near" : "against";
}

function volumeVerdict(asked: Conditions["volumeMl"], volumeMl: number | null): Verdict {
  return asked && volumeMl !== null ? verdictOf(shareOutside(volumeMl, asked)) : "fits";
}

function sideRange({ min, max }: SizeRange, index: number): ValueRange {
  return { min: min[index] ?? null, max: max[index] ?? null };
}

// Side by side, longest first: a size asked of two sides says nothing of a third
function sizeVerdict(asked: Conditions["sizeCm"], sizesCm: number[]): Verdict {
  if (!asked) return "fits";
  const shares = sizesCm.map((side, index) => shareOutside(side, sideRange(asked, index)));
  return verdictOf(Math.max(0, ...shares), NEAR_SHARE_OF_SIZE);
}

function materialVerdict(asked: MaterialCode[], materials: MaterialCode[], demotion: Demotion): Verdict {
  const [main, ...others] = materials;
  if (!demotion.hasMaterials || !asked.length || !main) return "fits";
  const isAsked = (material: MaterialCode) => asked.some((each) => areRelated(each, material));
  if (isAsked(main)) return "fits";
  return others.some(isAsked) ? demotion.otherMaterial : "against";
}

export function conditionFactor(conditions: Conditions, facts: ModelFacts, demotion: Demotion): number {
  const factors: Record<Verdict, number> = { fits: 1, near: Math.sqrt(demotion.against), against: demotion.against };
  return [
    volumeVerdict(conditions.volumeMl, facts.volumeMl),
    materialVerdict(conditions.materials, facts.materials, demotion),
    sizeVerdict(conditions.sizeCm, facts.sizesCm),
  ].reduce((factor, verdict) => factor * factors[verdict], 1);
}

// The fused ranking with the factors applied, cut to the limit. A model with no facts read stays as it is.
export function demoteByConditions(fused: FusedModel[], conditions: Conditions, facts: Map<number, ModelFacts>,
  demotion: Demotion, limit: number): FusedModel[] {
  const scored = fused.map((model) => {
    const known = facts.get(model.modelId);
    return known ? { ...model, score: model.score * conditionFactor(conditions, known, demotion) } : model;
  });
  return sortFused(scored).slice(0, limit);
}

// Near is the room a number said exactly gets: past an open bound it is against, as 750 ml is no "over 800 ml"
function matchOf(verdict: Verdict, isExact: boolean): Match {
  return verdict === "fits" || (verdict === "near" && isExact) ? "fits" : "against";
}

function amountMatch(asked: ValueRange, amount: number | null): Match {
  return amount === null ? "unknown" : matchOf(volumeVerdict(asked, amount), asked.min === asked.max);
}

// The first material confirms it, the one the hard filter compares. Named in a later place or only more widely (metal,
// asked stainless steel), it neither confirms nor goes against: a list's order is no proof of the body, a glass bottle
// with a bamboo lid comes as "bamboo, PP, glass". Stricter than the demotion's otherMaterial, which is about fair places.
function materialMatch(asked: MaterialCode[], materials: MaterialCode[]): Match {
  const [main] = materials;
  if (!main) return "unknown";
  if (asked.some((each) => isKindOf(main, each))) return "fits";
  return asked.some((each) => materials.some((material) => areRelated(each, material))) ? "unknown" : "against";
}

// The asked sides one by one, longest first
export function sideRanges(asked: SizeRange): ValueRange[] {
  return Array.from({ length: Math.max(asked.min.length, asked.max.length) }, (_, index) => sideRange(asked, index));
}

// How the asked sides are looked for among a model's, both longest first. One with a lower bound may be any side of the
// model, in the order of length: a mug asked 8 cm across is 12 x 8 cm in the catalogue, and nothing says which side a
// query means. An upper bound alone holds the longest side: "up to 15 cm" is no bag 30 cm wide. Where the model has as
// many sides as are asked, the two are the same.
export function isAnySide(ranges: ValueRange[]): boolean {
  return ranges.every(({ min }) => min !== null);
}

function hasSides(ranges: ValueRange[], sizesCm: number[], isWithin: (side: number, range: ValueRange) => boolean): boolean {
  if (!isAnySide(ranges)) {
    return ranges.every((range, index) => {
      const side = sizesCm[index];
      return side !== undefined && isWithin(side, range);
    });
  }
  let next = 0;
  return ranges.every((range) => {
    const place = sizesCm.findIndex((side, index) => index >= next && isWithin(side, range));
    next = place + 1;
    return place >= 0;
  });
}

// A side the model does not state confirms nothing. Without the sides asked a size stays unknown while a side could be
// the one meant, and goes against with none.
function sizeMatch(asked: SizeRange, sizesCm: number[]): Match {
  const isExact = asked.min.join() === asked.max.join();
  const ranges = sideRanges(asked);
  const isWithin = (side: number, range: ValueRange) =>
    matchOf(verdictOf(shareOutside(side, range), NEAR_SHARE_OF_SIZE), isExact) === "fits";
  if (hasSides(ranges, sizesCm, isWithin)) return "fits";
  if (sizesCm.length === ranges.length) return "against";
  const couldBeMeant = sizesCm.length < ranges.length
    ? sizesCm.every((side) => ranges.some((range) => isWithin(side, range)))
    : ranges.every((range) => sizesCm.some((side) => isWithin(side, range)));
  return couldBeMeant ? "unknown" : "against";
}

// A supplier lists what it offers, so a technique that is not there goes against, unless a code nothing explains may be it
function printMatch(asked: PrintTechnique[], techniques: PrintFact[]): Match {
  if (!techniques.length) return "unknown";
  if (asked.some((each) => techniques.includes(each))) return "fits";
  return techniques.includes(UNCONFIRMED_PRINT) ? "unknown" : "against";
}

export function conditionMatch({ volumeMl, materials, sizeCm, printTechniques, sheets, gsm, priceEur }: Conditions, facts: ModelFacts):
  ConditionMatch {
  return {
    volumeMl: volumeMl && amountMatch(volumeMl, facts.volumeMl),
    materials: materials.length ? materialMatch(materials, facts.materials) : null,
    sizeCm: sizeCm && sizeMatch(sizeCm, facts.sizesCm),
    printTechniques: printTechniques?.length ? printMatch(printTechniques, facts.printTechniques) : null,
    sheets: sheets ? amountMatch(sheets, facts.sheets) : null,
    gsm: gsm ? amountMatch(gsm, facts.gsm) : null,
    // Strict, its room given already (src/search/price-condition.ts): 10.50 is no "up to 10"
    priceEur: exactAmountMatch(priceEur, facts.priceEur),
  };
}

// A size said exactly with the room of the exact conditions; its bounds otherwise as they are
export function exactSize(asked: SizeRange): SizeRange {
  if (!asked.min.length || asked.min.join() !== asked.max.join()) return asked;
  const around = (sides: number[], share: number) => sides.map((side) => Math.round(side * share * SIDE_PLACES) / SIDE_PLACES);
  return { min: around(asked.min, 1 - EXACT_SHARE_OF_SIZE), max: around(asked.max, 1 + EXACT_SHARE_OF_SIZE) };
}

const isInRange = (value: number, { min, max }: ValueRange): boolean => (min === null || value >= min) && (max === null || value <= max);

// unknown only for want of a side: a bag of 30 x 20 cm goes against "up to 15 cm", though its second side alone would not,
// and against 21 x 14.8 as well. A model that states fewer sides than asked goes against with one none of them could be.
function exactSizeMatch(asked: SizeRange, sizesCm: number[]): Match {
  const ranges = sideRanges(exactSize(asked));
  if (hasSides(ranges, sizesCm, isInRange)) return "fits";
  const isAny = isAnySide(ranges);
  const couldFit = sizesCm.every((side, index) => {
    const range = ranges[index];
    return isAny ? ranges.some((each) => isInRange(side, each)) : range === undefined || isInRange(side, range);
  });
  return sizesCm.length < ranges.length && couldFit ? "unknown" : "against";
}

function exactAmountMatch(asked: ValueRange | null | undefined, amount: number | null): Match | null {
  if (!asked) return null;
  return amount === null ? "unknown" : isInRange(amount, asked) ? "fits" : "against";
}

// What the exact filter says of a model (src/search/exact-sql.ts, the same rules in SQL): a number is the one said,
// bounds hold strictly, a size has its room. unknown stays unknown: the catalogue does not say.
export function exactMatch(asked: Conditions, facts: ModelFacts): ConditionMatch {
  const words = conditionMatch(asked, facts);
  return {
    ...words,
    volumeMl: exactAmountMatch(asked.volumeMl, facts.volumeMl),
    sizeCm: asked.sizeCm && exactSizeMatch(asked.sizeCm, facts.sizesCm),
    sheets: exactAmountMatch(asked.sheets, facts.sheets),
    gsm: exactAmountMatch(asked.gsm, facts.gsm),
  };
}

// The conditions that fit only nearly: 480 ml for "500 ml". The card says so apart from what fits exactly, as the exact
// filter leaves such a model out (owner's decision 2026-12-22); conditionMatch keeps its words, which the confidence, the
// second pass and the grades stand on.
export function nearConditions(asked: Conditions, facts: ModelFacts): ConditionKey[] {
  const [words, exact] = [conditionMatch(asked, facts), exactMatch(asked, facts)];
  return CONDITION_KEYS.filter((key) => words[key] === "fits" && exact[key] !== "fits");
}

export interface CardConditions {
  match: ConditionMatch;
  near: ConditionKey[];
}

// The cards of a search: each model is held to the product of the query that gave it its place (src/search/rank.ts,
// interleave). One only a code found has no product, and a product with no conditions has nothing to say: neither is
// here. A model with no facts read is unknown, as one the catalogue says nothing of.
export function conditionMatches(fused: FusedModel[], conditions: Conditions[], facts: Map<number, ModelFacts>):
  Map<number, CardConditions> {
  return new Map(fused.flatMap(({ modelId, productIndex }): [number, CardConditions][] => {
    const asked = productIndex === undefined ? undefined : conditions[productIndex];
    if (!asked || !hasConditions(asked)) return [];
    const known = facts.get(modelId) ?? NO_FACTS;
    return [[modelId, { match: conditionMatch(asked, known), near: nearConditions(asked, known) }]];
  }));
}
