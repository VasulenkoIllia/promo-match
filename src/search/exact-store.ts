// The counts beside the exact conditions (src/search/exact.ts): how many models of the search confirm each condition its
// text names, how many confirm them together, and how many are left out because the catalogue does not say. A count is
// what the search would find with that tick alone: under the user's filters, over every category, since a steel flask of
// 600 ml is a vacuum flask as often as a bottle (of 77 such models 24 were in «Пляшки», 2026-12-22). They are words above
// the results, never the results: a count that fails or runs past its timeout is not told, and the search, paid for by
// then, goes on.
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { CodeHit } from "./codes.js";
import type { ConditionKey } from "./conditions.js";
import { type ExactAnswer, type ExactConditions, type ExactFilter, isUnconfirmed, namedConditions, withExact } from "./exact.js";
import { confirmedSql, exactSql, pricedModelsSql } from "./exact-sql.js";
import { FAILURE_CHARS } from "./name-match-store.js";
import type { Conditions } from "./query-parse-contract.js";
import {
  type CandidateQuery, COUNT_TIMEOUT, factColumns, factsOf, type FactsRow, modelFilter, readInTransaction, readPassingModels,
  readSharedCategoryIds, serialSettings, STATEMENT_TIMEOUT, textVectorsSql,
} from "./store.js";

// The first cards: their categories are those a manager looks for, the far end of a short list may be of any
const CATEGORY_MODELS = 24;

// Why a count was not made, for the log
export type OnCountFailure = (reason: string) => void;

function orNull<T>(count: Promise<T>, onFailure: OnCountFailure): Promise<T | null> {
  return count.catch((error: unknown) => {
    onFailure(error instanceof Error ? error.message.slice(0, FAILURE_CHARS) : String(error));
    return null;
  });
}

// A model with no vector yet (an import before its embeddings run) is not in the search, so no count has it. By its
// text, which every embedded model has: the check by photos took twice as long (164 ms against 88, EXPLAIN 2026-12-22).
function searchedModels({ model, textVariant, filters, freshRuns }: CandidateQuery): Prisma.Sql {
  return Prisma.sql`FROM product_model m JOIN source s ON s.id = m.source_id
    WHERE ${modelFilter(filters, freshRuns)}
      AND EXISTS (SELECT 1 FROM text_embedding t WHERE t.model_id = m.id AND t.embedding_model = ${textVectorsSql({ model, textVariant })})`;
}

export function conditionCountsSql(query: CandidateQuery, conditions: Conditions, keys: ConditionKey[], together: ConditionKey[],
  pricedModelIds?: number[]): Prisma.Sql {
  const confirmed = keys.map((key) => confirmedSql(key, conditions, pricedModelIds));
  const counts = confirmed.map((each) => Prisma.sql`count(*) FILTER (WHERE ${each})`);
  return Prisma.sql`SELECT ARRAY[${Prisma.join(counts, ", ")}]::integer[] AS models,
      (count(*) FILTER (WHERE ${exactSql({ conditions, keys: together, pricedModelIds })}))::integer AS together
    ${searchedModels(query)} AND (${Prisma.join(confirmed.map((each) => Prisma.sql`(${each})`), " OR ")})`;
}

export type ConditionCounts = Omit<ExactAnswer, "hidden">;

// query: the search's under the user's filters, held to no condition. held: the filter the results have, if any. priced:
// the models of the price the conditions name, if they name one.
export async function readConditionCounts(db: PrismaClient, query: CandidateQuery, conditions: Conditions, held: ExactFilter | undefined,
  onFailure: OnCountFailure, priced: Promise<number[] | undefined> = Promise.resolve(undefined)): Promise<ConditionCounts> {
  const keys = namedConditions(conditions);
  if (!keys.length) return { conditions: [], together: null };
  const rows = await orNull(priced.then((ids) => readInTransaction<{ models: number[]; together: number }>(db, serialSettings(COUNT_TIMEOUT),
    conditionCountsSql(query, conditions, keys, held?.keys ?? keys, ids))), onFailure);
  const [counts] = rows ?? [];
  return {
    conditions: keys.map((key, index) => ({ key, models: counts?.models[index] ?? null, isHeld: Boolean(held?.keys.includes(key)) })),
    together: counts?.together ?? null,
  };
}

// The ids alone: a catalogue holds tens of thousands of models at most, and their array goes back as one parameter
async function readPricedModels(db: PrismaClient, asked: Conditions | null, scope: CandidateQuery["filters"]["scope"]):
  Promise<number[] | undefined> {
  if (!asked?.priceEur) return undefined;
  const rows = await readInTransaction<{ id: number }>(db, serialSettings(STATEMENT_TIMEOUT), pricedModelsSql(asked.priceEur, scope));
  return rows.map((row) => row.id);
}

export interface HeldQuery {
  // The search's candidates, held to the conditions of the text where that is asked
  candidates: Promise<CandidateQuery>;
  // Never rejects; null: the text was not read, or asks for several products
  counts: Promise<ConditionCounts | null>;
}

// base: the query under the user's filters alone, which the counts stand on. named: the conditions of the text once it is
// read. The candidates wait for them only when asked to be held (exactConditions). The models of a price are read once for
// both: a failure of that read fails a search held to the price, and only takes the numbers from any other.
export function holdToConditions(db: PrismaClient, base: CandidateQuery, exactConditions: ExactConditions | undefined,
  named: Promise<Conditions | null>, onFailure: OnCountFailure): HeldQuery {
  const priced = named.then((asked) => readPricedModels(db, asked, base.filters.scope));
  // Told where it is awaited, if it is
  priced.catch(() => undefined);
  const held = (asked: Conditions | null) => withExact(base.filters, exactConditions, asked);
  const hold = async (asked: Conditions | null): Promise<CandidateQuery> => {
    const filters = held(asked);
    if (!filters.exact?.keys.includes("priceEur")) return { ...base, filters };
    return { ...base, filters: { ...filters, exact: { ...filters.exact, pricedModelIds: await priced } } };
  };
  return {
    candidates: exactConditions === undefined ? Promise.resolve(base) : named.then(hold),
    counts: named.then((asked) => asked && readConditionCounts(db, base, asked, held(asked).exact, onFailure, priced), () => null),
  };
}

// The shared categories of the given models, as the filter by category maps them (src/search/store.ts, inSharedCategories)
async function readCategoriesOf(db: PrismaClient, modelIds: number[]): Promise<number[]> {
  if (!modelIds.length) return [];
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT sc.category_id AS id FROM product_model m JOIN source_category sc ON sc.source_id = m.source_id AND sc.path = m.category->'en'
    WHERE m.id = ANY(${modelIds}::integer[])
    UNION
    SELECT mc.category_id FROM model_category mc WHERE mc.model_id = ANY(${modelIds}::integer[])`;
  return rows.map((row) => row.id);
}

async function readNamedCategories(db: PrismaClient, codes: string[]): Promise<number[]> {
  if (!codes.length) return [];
  return (await readSharedCategoryIds(db, codes)).flatMap(({ categoryId }) => (categoryId === null ? [] : [categoryId]));
}

export function unconfirmedSql(query: CandidateQuery, held: ExactFilter, categoryIds: number[]): Prisma.Sql {
  return Prisma.sql`SELECT ${factColumns(held.keys.includes("priceEur"))} ${searchedModels({ ...query, filters: { ...query.filters, sharedCategoryIds: categoryIds } })}
    AND ${exactSql(held)} IS NOT TRUE`;
}

// How many models of the results' categories were left out only because the catalogue does not say: over every category
// the number would say nothing, as no pen has a capacity (18 of 21 thousand models, 2026-12-22). With no results the
// categories the user filters by, or those the text names (namedCodes), stand in; with none there is no number to give.
// Whether a model goes against a condition or only does not say is the cards' rule (isUnconfirmed), read from its facts:
// 18 ms for the 1713 models of five categories (EXPLAIN 2026-12-22).
async function countHidden(db: PrismaClient, query: CandidateQuery, held: ExactFilter, modelIds: number[], namedCodes: string[]):
  Promise<number | null> {
  const categoryIds = modelIds.length ? await readCategoriesOf(db, modelIds.slice(0, CATEGORY_MODELS))
    : query.filters.sharedCategoryIds ?? await readNamedCategories(db, namedCodes);
  if (!categoryIds.length) return null;
  const rows = await readInTransaction<FactsRow>(db, serialSettings(COUNT_TIMEOUT), unconfirmedSql(query, held, categoryIds));
  return rows.filter((row) => isUnconfirmed(held, factsOf(row))).length;
}

export function readHiddenCount(db: PrismaClient, query: CandidateQuery, held: ExactFilter, modelIds: number[], namedCodes: string[],
  onFailure: OnCountFailure): Promise<number | null> {
  return orNull(countHidden(db, query, held, modelIds, namedCodes), onFailure);
}

// The models a code or a name in the text puts first obey the conditions held as those of the lists do
export async function keepConfirmed(db: PrismaClient, query: CandidateQuery, hits: CodeHit[], nameIds: number[]):
  Promise<{ hits: CodeHit[]; nameIds: number[] }> {
  if (!query.filters.exact || (!hits.length && !nameIds.length)) return { hits, nameIds };
  const passing = new Set(await readPassingModels(db, [...hits.map((hit) => hit.modelId), ...nameIds], query.filters, query.freshRuns));
  return { hits: hits.filter((hit) => passing.has(hit.modelId)), nameIds: nameIds.filter((id) => passing.has(id)) };
}
