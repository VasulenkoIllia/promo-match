// The exact conditions of a search (owner's decision 2026-12-22): the switch «Лише точні збіги» and a tick for each
// condition the text names. A model stays only where the catalogue confirms every condition held; the order stays the
// one by likeness. Which conditions are held is known once the text is read, so one search is enough. Pure; the filter
// in SQL is src/search/exact-sql.ts, the counts src/search/exact-store.ts.
import { CONDITION_KEYS, type ConditionKey, exactMatch, type ModelFacts } from "./conditions.js";
import type { Conditions } from "./query-parse-contract.js";
import type { StoreFilters } from "./store.js";

// What a search asks to hold: every condition its text names, or those of a list; one the text does not name holds nothing
export type ExactConditions = "all" | ConditionKey[];

export interface ExactFilter {
  conditions: Conditions;
  // The conditions held, at least one
  keys: ConditionKey[];
  // The models whose card has the price asked, where it is among the keys (src/search/exact-store.ts)
  pricedModelIds?: number[];
}

export interface ExactAnswer {
  // The conditions the text names, each with how many models of the search confirm it (exact-store.ts); null: the count
  // ran past its timeout. isHeld: the results were held to it.
  conditions: { key: ConditionKey; models: number | null; isHeld: boolean }[];
  // The models that confirm every condition held, or every one named while none is; null as above
  together: number | null;
  // Of the categories of the first results (with none, of those the text names), the models left out only because the
  // catalogue does not say; null: nothing was held, no category is known, or the count ran past its timeout
  hidden: number | null;
}

// The conditions of a query about one product; null for one of several, where each has conditions of its own and a
// filter by one would hide the others
export function oneProductConditions(conditions: Conditions[]): Conditions | null {
  const [only, ...others] = conditions;
  return only && !others.length ? only : null;
}

export function namedConditions(conditions: Conditions): ConditionKey[] {
  const isNamed: Record<ConditionKey, boolean> = {
    volumeMl: conditions.volumeMl !== null,
    materials: conditions.materials.length > 0,
    sizeCm: conditions.sizeCm !== null,
    printTechniques: Boolean(conditions.printTechniques?.length),
    sheets: Boolean(conditions.sheets),
    gsm: Boolean(conditions.gsm),
    priceEur: Boolean(conditions.priceEur),
  };
  return CONDITION_KEYS.filter((key) => isNamed[key]);
}

function heldConditions(asked: ExactConditions | undefined, named: ConditionKey[]): ConditionKey[] {
  if (asked === undefined) return [];
  return asked === "all" ? named : named.filter((key) => asked.includes(key));
}

// The search's filters with the conditions held; as they were when nothing is
export function withExact(filters: StoreFilters, asked: ExactConditions | undefined, conditions: Conditions | null): StoreFilters {
  const keys = conditions ? heldConditions(asked, namedConditions(conditions)) : [];
  return conditions && keys.length ? { ...filters, exact: { conditions, keys } } : filters;
}

// The catalogue says nothing against the conditions held, but does not confirm them all: such a model is left out for
// want of data
export function isUnconfirmed({ conditions, keys }: ExactFilter, facts: ModelFacts): boolean {
  const words = exactMatch(conditions, facts);
  return keys.some((key) => words[key] === "unknown") && keys.every((key) => words[key] !== "against");
}
