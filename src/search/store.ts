// The search's reads (stage 4): the nearest catalogue photos and model texts of one embedding model, under the filters,
// and the details of the models found. The nearest-neighbour queries go through the model's HNSW index, or rank every
// candidate when the filters leave few: the index's name and cast are literals (src/search/models.ts), the query
// vector is a parameter.
import type { CategoryName } from "../categories/codes.js";
import { shownLanguage, shownPath, shownPathLanguage, shownText, type TextLanguage } from "../catalog/shown-texts.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { IN_CATALOGUE, IN_SCOPE, IN_SEARCH, vectorText } from "../embeddings/store.js";
import { jsonParam } from "../import/write.js";
import { isMaterialCode, type MaterialCode } from "../suppliers/materials.js";
import { isPrintFact, type PrintTechnique } from "../suppliers/printing.js";
import { isRecord } from "../suppliers/normalize.js";
import type { OfferKind, SourceKind } from "../suppliers/types.js";
import { type CodeMatch, REF_CODE_SOURCES } from "./codes.js";
import type { ModelFacts } from "./conditions.js";
import { SearchTimedOut } from "./errors.js";
import type { ExactFilter } from "./exact.js";
import { CARD_PRICE_EUR, confirmingMaterials, exactSql } from "./exact-sql.js";
import { isSearchModelName, isTextVariantName, SEARCH_MODELS, type SearchModelName, TEXT_VARIANTS, type TextVariantName } from "./models.js";
import type { SizeRange, ValueRange } from "./query-parse-contract.js";
import type { PhotoHit, TextHit } from "./rank.js";
import { DEFAULT_SCOPE, scopeFilters, type SourceScope } from "./scope.js";

// An ORDER BY key on photo p: a photo the embeddings run could not take (failed) has no reduced copy, and most such give
// the screen no picture either (the supplier's link gives 404, the file is no JPEG or PNG), so a card or a cover takes
// it only when no other photo is left. Makito 21559 showed none by its code so (feedback 2026-11-23 item 12; 73 Makito
// models on prod 2026-12-06). A picture too big for the provider fails too and would load; a cover of it moves to the
// model's next photo, which the owner took (2026-12-06).
export const FAILED_PHOTO_LAST = Prisma.sql`p.status = 'failed'`;

// The literals of a model's index: its name for the WHERE of the partial index, the cast of its expression. Raw SQL,
// so the name is checked against the list here too, not only by the callers' types.
export function indexSql(model: SearchModelName): { name: Prisma.Sql; cast: Prisma.Sql } {
  if (!isSearchModelName(model)) throw new Error(`not a search model: ${String(model)}`);
  return {
    name: Prisma.raw(`'${model}'`),
    cast: Prisma.raw(`halfvec(${SEARCH_MODELS[model].dimensions})`),
  };
}

export interface CategoryFilter {
  source: string;
  // A prefix of the supplier's English category path: ["BAGS & BACKPACKS"] or ["BAGS & BACKPACKS", "backpacks"]
  path: string[];
}

export interface SearchFilters {
  // Whose models (src/search/scope.ts): the suppliers' when left out
  scope?: SourceScope;
  sources?: string[];
  categories?: CategoryFilter[];
  // Codes of the shared category list (src/categories): a group's code stands for all its categories
  sharedCategories?: string[];
  // At least one active variant with this much in stock
  minStock?: number;
  // At least one active variant with one of these marks of its supplier, minStock on that same variant (Axpol and Blue
  // Collection mark them, decision 2026-12-07)
  offers?: OfferKind[];
  // Hard filters: a model the catalogue says nothing of does not pass. The search's own use of these facts is soft
  // (src/search/conditions.ts); these are for when the screen asks for only what is known to fit.
  volumeMl?: Partial<ValueRange>;
  // Codes of the shared list; the first material of a model is the one compared, or a supplier that lists a lid's
  // plastic would pass as plastic. It passes as the asked material or a kind of it, not as a broader one: the search's
  // soft use takes both ways, but a model that says only metal does not confirm stainless steel.
  materials?: MaterialCode[];
  sizeCm?: Partial<SizeRange>;
}

// The filters as the nearest queries take them: the shared category codes resolved to the ids of their categories
// (src/search/search.ts, resolveFilters); filters with codes still in them do not fit. An empty list lets no model pass.
export type StoreFilters = Omit<SearchFilters, "sharedCategories"> & {
  sharedCategories?: never;
  sharedCategoryIds?: number[];
  // Facts no screen filters by: only the second pass holds a list to them (src/search/condition-pass.ts)
  printTechniques?: PrintTechnique[];
  sheets?: Partial<ValueRange>;
  // The conditions of the query's text the search is held to (src/search/exact.ts)
  exact?: ExactFilter;
  // Only these models: a text beside a photo orders what the photo's lists found (src/search/search.ts, refined)
  modelIds?: number[];
};

// The last complete import of each source (source id to sync_run id), read once per search (readFreshRuns)
export type FreshRuns = Record<number, number>;

// The rows a list ranks: a model's vectors of photos in the search, or of model texts, of models that pass the filters
export interface CandidateQuery {
  model: SearchModelName;
  // The text lists read these vectors in place of the model's own (the independent test only)
  textVariant?: TextVariantName;
  filters: StoreFilters;
  freshRuns: FreshRuns;
  // Every photo of a model with a vector (the setting «Усі фото товару»), not only its 3 in the search
  isAllPhotos?: boolean;
}

// The name of the text vectors a list reads, a literal as indexSql's: a variant only beside the model that made it
export function textVectorsSql({ model, textVariant }: Pick<CandidateQuery, "model" | "textVariant">): Prisma.Sql {
  if (textVariant === undefined) return indexSql(model).name;
  if (!isTextVariantName(textVariant) || TEXT_VARIANTS[textVariant].model !== model) {
    throw new Error(`not text vectors of ${model}: ${String(textVariant)}`);
  }
  return Prisma.raw(`'${textVariant}'`);
}

// index: through the model's HNSW index, which may stop short under narrow filters (MAX_SCAN_TUPLES); exact: the
// distance of every candidate, sorted, for filters that leave few of them (src/search/search.ts, listScans)
export type ListScan = "index" | "exact";

export interface NearestQuery extends CandidateQuery {
  vector: number[];
  // Nearest rows to fetch: photos for a photo list, models for a text list
  limit: number;
  scan: ListScan;
}

// pgvector's iterative scan goes on through the index until the filters have let enough rows pass, at most this many
// rows. Relaxed order comes back nearly sorted: the ranking sorts again (src/search/rank.ts). 20 000 held for 116
// thousand photo vectors, and every photo with a vector (stage 4, about 192 thousand) needs 40 000: on the copy of prod
// 2026-11-24, at the share of photos in the search a full pass leaves, one small source's photo list came short (Blue
// Collection 65 of 288 rows, Easy Gifts 87) at 20 000; a scan under 40 000 took 130-250 ms there on a warm cache, as
// under 20 000 (both ended sooner, for their memory: SCAN_MEM_MULTIPLIER). A source's photo list is exact since
// 2026-12-08 while its candidates fit (src/search/search.ts, exactMaxRows): this bound is for the lists left to the index.
const MAX_SCAN_TUPLES = 40_000;
// The other bound of every scan through an index, its memory: work_mem (4 MB unless the server sets it) times this, 1 by
// pgvector's default (README v0.8.7: to be raised when raising hnsw.max_scan_tuples does not improve recall). With 1 a
// scan ends at 22-31 thousand tuples, short of MAX_SCAN_TUPLES; with 2, 4 and 8 alike at 42-50 thousand, where
// MAX_SCAN_TUPLES ends it (approximately, as pgvector says). With 2 the lists of over 20 thousand candidates found
// 97.3-98.8% of the exact rows against 88.7-97.1% with 1 (the copy of prod on a warm cache, 205 thousand photo
// vectors, EXPLAIN 2026-12-08). 2 went to prod that day and was taken back to 1 in the code: prod reads the index
// from disk (shared_buffers 128 MB, the photo index 729 MB), and there a photo list under a minimum stock alone read
// 43 thousand index pages with 2 against 21 thousand with 1 and took 4.0-6.0 s against 1.6 s (one run with 1, after
// a run with 2), past STATEMENT_TIMEOUT, so the search answered 504 three times of three (docs «Пошук», «Постачальник
// і залишок»). To be raised again only by a measurement on prod, once the database keeps the index in memory. Set
// though it is the default, so that the bound stays the code's own.
const SCAN_MEM_MULTIPLIER = 1;
// The most candidates an exact list ranks, about 100 ms locally (EXPLAIN 2026-10-30): the bound of before stage 4, so an
// exact list costs what it did
export const EXACT_MAX_ROWS = 20_000;
// Prisma gives up on a transaction after 5 s with an error of its own: a nearest query is to fail before that, as a
// timeout, and is read as one when it does not (expiredAfterMs)
// (a filter no row passes scans to its bounds in 160-350 ms on a warm cache, EXPLAIN 2026-12-08; about 1 s locally on
// 2026-10-29)
export const STATEMENT_TIMEOUT = "4s";
// A count runs beside the provider's call and gives up sooner: its list then goes through the index, as before the
// count (src/search/search.ts, listScans). A count up to EXACT_MAX_ROWS takes 2-104 ms under a source and 111-255 ms
// under a minimum stock alone, and 20 of those at once 571-698 ms (the copy of prod, EXPLAIN 2026-12-08).
export const COUNT_TIMEOUT = "1s";
const STATEMENT_TIMEOUT_CODE = "57014";
// Prisma's code of every failure of a transaction itself
const TRANSACTION_ERROR_CODE = "P2028";
// hnsw.ef_search at least the rows asked for, which pgvector caps at 1000
const MAX_EF_SEARCH = 1_000;
const MIN_EF_SEARCH = 100;
// A text list scans as wide as pgvector lets it, not as its 100 rows: a query's text lies farther from the catalogue's
// texts than they lie from each other, and at 100 the index passed over near ones. 1180 saved query vectors on the copy
// of prod 2026-12-08, with no filter: 97.7% of the exact top 100 and the exact first lost 14 times at 100; 99.7% and 3
// at 1000; one word 91.4% against 98.7%, a model's name word 59.5% against 93.9%; 7 ms against 11 ms at the median
// (10 against 58 ms in one run on prod). Under a source or a minimum stock 97.2-97.6% against 98.7-99.5%, 0-3 ms more.
// The texts' index is small (19 thousand vectors, 79 MB); a photo list keeps its rows' width.
const TEXT_EF_SEARCH = MAX_EF_SEARCH;

// The import logs its runs as kind 'catalog'; a source with none succeeded has no fresh stock
export async function readFreshRuns(db: PrismaClient): Promise<FreshRuns> {
  const rows = await db.$queryRaw<{ sourceId: number; runId: number }[]>`
    SELECT source_id AS "sourceId", max(id) AS "runId" FROM sync_run
    WHERE kind = 'catalog' AND status = 'succeeded' GROUP BY source_id`;
  return Object.fromEntries(rows.map((row) => [row.sourceId, row.runId]));
}

// Stock st of variant v that the last complete import of its source still had: a variant missing from the stock feed
// keeps its old row (docs/integrations.md, «Імпорт каталогів»). The runs come as a parameter, not as a subquery per
// row: with one the planner joined every stock row to every candidate model (600 ms against 300, EXPLAIN 2026-10-29).
export function freshStock(runs: FreshRuns): Prisma.Sql {
  return Prisma.sql`st.last_seen_run_id >= (${JSON.stringify(runs)}::jsonb ->> v.source_id::text)::integer`;
}

// Side by side with the model's sides, longest first; a side the model does not state says nothing
function sideFilters(sides: number[] | undefined, operator: Prisma.Sql): Prisma.Sql[] {
  return (sides ?? []).map((side, index) =>
    Prisma.sql`(m.sizes_cm[${index + 1}::integer] IS NULL OR m.sizes_cm[${index + 1}::integer] ${operator} ${side})`);
}

function factFilters({ volumeMl, materials, sizeCm, printTechniques, sheets }: StoreFilters): Prisma.Sql[] {
  const parts: Prisma.Sql[] = [];
  // numeric: the bounds around an exact number are not whole (src/search/conditions.ts, conditionRoom), the column is
  if (volumeMl?.min != null) parts.push(Prisma.sql`m.volume_ml >= ${volumeMl.min}::numeric`);
  if (volumeMl?.max != null) parts.push(Prisma.sql`m.volume_ml <= ${volumeMl.max}::numeric`);
  if (materials?.length) parts.push(Prisma.sql`m.materials[1] = ANY(${confirmingMaterials(materials)}::text[])`);
  if (sizeCm?.min?.length || sizeCm?.max?.length) {
    parts.push(Prisma.sql`cardinality(m.sizes_cm) > 0`, ...sideFilters(sizeCm.min, Prisma.sql`>=`),
      ...sideFilters(sizeCm.max, Prisma.sql`<=`));
  }
  if (printTechniques?.length) parts.push(Prisma.sql`m.print_techniques && ${printTechniques}::text[]`);
  if (sheets?.min != null) parts.push(Prisma.sql`m.sheets >= ${sheets.min}::numeric`);
  if (sheets?.max != null) parts.push(Prisma.sql`m.sheets <= ${sheets.max}::numeric`);
  return parts;
}

// The model is in the sources and categories asked for and within the facts asked for: the search's filter and the
// catalogue's (src/catalog/store.ts), each with its scope. On product_model m joined with source s.
export function placeFilters(filters: StoreFilters, scope: SourceScope): Prisma.Sql[] {
  const parts: Prisma.Sql[] = [];
  // The codes as an array, as the ids of shared categories below: a function over jsonb counts as 100 rows to the
  // planner, which then read a source's models last, after every photo in the search (the exact photo list of Easy Gifts
  // 211 ms, 17 ms with the array, where it starts from the source; the copy of prod, EXPLAIN 2026-12-08)
  if (filters.sources?.length) parts.push(Prisma.sql`s.code = ANY(${filters.sources}::text[])`);
  if (filters.categories?.length) {
    // Every name of the filter's path equals the category's name at the same level
    parts.push(Prisma.sql`EXISTS (
      SELECT 1 FROM jsonb_to_recordset(${jsonParam(filters.categories)}::jsonb) AS c(source text, path jsonb)
      WHERE c.source = s.code AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(c.path) WITH ORDINALITY AS x(name, i)
        WHERE (m.category->'en')->>(x.i::integer - 1) IS DISTINCT FROM x.name))`);
  }
  if (filters.sharedCategoryIds) parts.push(inSharedCategories(filters.sharedCategoryIds, scope));
  parts.push(...factFilters(filters));
  return parts;
}

// A supplier's model by its whole English path mapped to one of the categories, a competitor's by the category given to
// it (model_category, src/competitors/categories.ts). The ids go as an array, not jsonb: the planner then sees how many
// paths they have (a set-returning function counts as 100 rows, so a category of one path looked like most of the
// catalogue and the exact lists scanned every photo, EXPLAIN 2026-10-30). Null ids: in any category. One form per scope:
// the two EXISTS joined by OR took a count of photo candidates from 17-32 ms to 155-200 ms, and two lists by IN to
// about 80 ms (2026-11-30, local), so the suppliers' scope keeps its form and only «all» pays for both.
function inSharedCategories(categoryIds: number[] | null, scope: SourceScope): Prisma.Sql {
  const ofIds = (column: Prisma.Sql) => (categoryIds === null ? Prisma.empty : Prisma.sql`AND ${column} = ANY(${categoryIds}::integer[])`);
  const ofPath = ofIds(Prisma.sql`sc.category_id`);
  const ofModel = ofIds(Prisma.sql`mc.category_id`);
  if (scope === "suppliers") {
    return Prisma.sql`EXISTS (SELECT 1 FROM source_category sc
      WHERE sc.source_id = m.source_id AND sc.path = m.category->'en' ${ofPath})`;
  }
  const byModel = Prisma.sql`m.id IN (SELECT mc.model_id FROM model_category mc WHERE true ${ofModel})`;
  if (scope === "competitors") return byModel;
  return Prisma.sql`((m.source_id, m.category->'en') IN (SELECT sc.source_id, sc.path FROM source_category sc WHERE true ${ofPath})
    OR ${byModel})`;
}

// Of variant v: at least this much fresh stock; empty without minStock
export function stockFilter(minStock: number | undefined, freshRuns: FreshRuns): Prisma.Sql {
  return minStock === undefined ? Prisma.empty
    : Prisma.sql`AND EXISTS (SELECT 1 FROM stock st WHERE st.variant_id = v.id AND ${freshStock(freshRuns)}
        AND st.in_stock >= ${minStock})`;
}

// Of variant v: one of the supplier's marks asked for; empty without offers. The search's filter and the catalogue's.
// On the enum itself, not its text: the planner then reads the column's statistics (database review 2026-12-07).
export function offerFilter(offers: OfferKind[] | undefined): Prisma.Sql {
  return offers?.length ? Prisma.sql`AND v.offer = ANY(${offers}::offer_kind[])` : Prisma.empty;
}

// A model passes when it is of the scope's sources (the suppliers' when left out), active, in its place (placeFilters),
// and has an active variant (with fresh stock and a mark of its supplier when asked). On product_model m joined with
// source s.
export function modelFilter(filters: StoreFilters, freshRuns: FreshRuns): Prisma.Sql {
  const scope = filters.scope ?? DEFAULT_SCOPE;
  const parts = [...scopeFilters(scope), Prisma.sql`m.is_active`];
  if (filters.modelIds) parts.push(Prisma.sql`m.id = ANY(${filters.modelIds}::integer[])`);
  parts.push(...placeFilters(filters, scope));
  if (filters.exact) parts.push(exactSql(filters.exact));
  parts.push(Prisma.sql`EXISTS (SELECT 1 FROM variant v WHERE v.model_id = m.id AND v.is_active
    ${stockFilter(filters.minStock, freshRuns)} ${offerFilter(filters.offers)})`);
  return Prisma.join(parts, " AND ");
}

// Model codes and SKUs of the sources the scope reads, whatever the case a person wrote them in: neither has two
// spellings of one code (2026-10-30). A SKU of an inactive variant still names its model. The reference of REF_CODE_SOURCES counts as a
// model code (2026-11-05). A competitor's model is named by the supplier's code of the model it is paired with (competitor_match), so a
// supplier's code reaches the competitors that sell its model, and, where the scope reads competitors, by its own page
// number and its colours' articles (owner's decision 2026-12-24). In the suppliers' scope these name nothing: their digits
// can meet a supplier's code, and a number found there would leave the text. The scope's filter then keeps the models it
// reads.
export async function readCodeMatches(db: PrismaClient, keys: string[], scope: SourceScope = DEFAULT_SCOPE):
  Promise<Map<string, CodeMatch[]>> {
  const ofScope = scope === "suppliers" ? Prisma.sql`AND s.kind = 'supplier'` : Prisma.empty;
  const rows = await db.$queryRaw<(Pick<CodeMatch, "modelId" | "label" | "isModelCode"> & {
    key: string; pairedModelId: number | null; isCompetitorCode: boolean;
  })[]>`
    WITH named AS (
      SELECT lower(m.code) AS key, m.id AS "modelId", s.code || ' ' || m.code AS label, true AS "isModelCode",
        s.kind = 'competitor' AS "isCompetitorCode"
      FROM product_model m JOIN source s ON s.id = m.source_id
      WHERE lower(m.code) = ANY(${keys}::text[]) ${ofScope}
      UNION
      SELECT lower(m.external_id), m.id, s.code || ' ' || m.code, true, false
      FROM product_model m JOIN source s ON s.id = m.source_id
      WHERE s.code = ANY(${[...REF_CODE_SOURCES]}::text[]) AND lower(m.external_id) = ANY(${keys}::text[])
      UNION
      SELECT lower(v.sku), m.id, s.code || ' ' || m.code, false, s.kind = 'competitor'
      FROM variant v JOIN product_model m ON m.id = v.model_id JOIN source s ON s.id = m.source_id
      WHERE lower(v.sku) = ANY(${keys}::text[]) ${ofScope})
    SELECT key, "modelId", label, "isModelCode", "isCompetitorCode", NULL::integer AS "pairedModelId" FROM named
    UNION ALL
    SELECT x.key, c.id, cs.code || ' ' || c.code, x."isModelCode", false, x."modelId"
    FROM named x JOIN competitor_match cm ON cm.model_id = x."modelId"
      JOIN product_model c ON c.id = cm.competitor_model_id JOIN source cs ON cs.id = c.source_id`;
  return Map.groupBy(rows.map(({ pairedModelId, isCompetitorCode, ...row }) => ({
    ...row, ...(pairedModelId === null ? {} : { pairedModelId }), ...(isCompetitorCode ? { isCompetitorCode: true as const } : {}),
  })), (row) => row.key);
}

// The models of the list that pass the filters: a code found by name obeys them like a model found by a list
export async function readPassingModels(db: PrismaClient, modelIds: number[], filters: StoreFilters, freshRuns: FreshRuns):
  Promise<number[]> {
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT m.id FROM product_model m JOIN source s ON s.id = m.source_id
    WHERE m.id = ANY(${modelIds}::integer[]) AND ${modelFilter(filters, freshRuns)}`;
  return rows.map((row) => row.id);
}

// enable_sort off for an index list's transaction only: a vector is stored out of line (TOAST), so the table looks a few MB
// to the planner and a scan with an exact sort looks cheaper than the index, while reading every vector takes 200 ms
// against 12 ms through it. With no sort allowed, ORDER BY distance LIMIT n goes through the index. enable_seqscan off,
// as pgvector's guide suggests, did it too, but was up to 40% slower with filters (EXPLAIN 2026-10-29, docs «Пошук»).
function scanSettings({ scan, limit }: NearestQuery, kind: ListKind): Prisma.Sql {
  if (scan === "exact") return serialSettings(STATEMENT_TIMEOUT);
  const efSearch = kind === "text" ? TEXT_EF_SEARCH : Math.min(Math.max(limit, MIN_EF_SEARCH), MAX_EF_SEARCH);
  return Prisma.sql`SELECT set_config('hnsw.ef_search', ${String(efSearch)}, true),
    set_config('hnsw.iterative_scan', 'relaxed_order', true),
    set_config('hnsw.max_scan_tuples', ${String(MAX_SCAN_TUPLES)}, true),
    set_config('hnsw.scan_mem_multiplier', ${String(SCAN_MEM_MULTIPLIER)}, true),
    set_config('enable_sort', 'off', true),
    set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true)`;
}

// No parallel workers for an exact list or a count: a query with workers takes segments of the database's shared memory
// (/dev/shm, 64 MB by Docker's default, 256 MB in docker-compose.yml), and the lists and the counts of searches run side
// by side. On the copy of prod 2026-12-08, of 30 exact photo lists of a source read 5 at once 9-14 failed with 53100
// (could not resize shared memory segment), and of 60 counts under a minimum stock read 10 at once 38-44 did. That is no
// timeout, so the whole search would fail; without workers none failed.
export function serialSettings(timeout: string): Prisma.Sql {
  return Prisma.sql`SELECT set_config('max_parallel_workers_per_gather', '0', true),
    set_config('statement_timeout', ${timeout}, true)`;
}

export function timeoutSettings(timeout: string): Prisma.Sql {
  return Prisma.sql`SELECT set_config('statement_timeout', ${timeout}, true)`;
}

function photoRows({ model, filters, freshRuns, isAllPhotos }: CandidateQuery): Prisma.Sql {
  const inSearch = isAllPhotos ? IN_CATALOGUE : Prisma.sql`${IN_SCOPE} AND ${IN_SEARCH}`;
  return Prisma.sql`FROM photo_embedding e
    JOIN photo p ON p.id = e.photo_id
    JOIN product_model m ON m.id = p.model_id
    JOIN source s ON s.id = m.source_id
    WHERE e.embedding_model = ${indexSql(model).name} AND ${inSearch}
      AND ${modelFilter(filters, freshRuns)}`;
}

function textRows(query: CandidateQuery): Prisma.Sql {
  return Prisma.sql`FROM text_embedding t
    JOIN product_model m ON m.id = t.model_id
    JOIN source s ON s.id = m.source_id
    WHERE t.embedding_model = ${textVectorsSql(query)} AND ${modelFilter(query.filters, query.freshRuns)}`;
}

// An exact list ranks its candidates in a materialized CTE: an ORDER BY over it cannot reach the HNSW index, and the
// sort is allowed (scanSettings), so every candidate's distance counts
function nearestSql({ scan, limit }: NearestQuery, columns: Prisma.Sql, rows: Prisma.Sql): Prisma.Sql {
  if (scan === "exact") {
    return Prisma.sql`
      WITH candidates AS MATERIALIZED (SELECT ${columns} ${rows})
      SELECT * FROM candidates ORDER BY distance LIMIT ${limit}`;
  }
  return Prisma.sql`
    SELECT ${columns} ${rows}
    ORDER BY distance LIMIT ${limit}`;
}

export function nearestPhotosSql(query: NearestQuery): Prisma.Sql {
  const { cast } = indexSql(query.model);
  return nearestSql(query, Prisma.sql`p.model_id AS "modelId", e.photo_id AS "photoId", e.image_sha256 AS "imageSha256",
      e.embedding::${cast} <=> ${vectorText(query.vector)}::${cast} AS distance`, photoRows(query));
}

export function nearestTextsSql(query: NearestQuery): Prisma.Sql {
  const { cast } = indexSql(query.model);
  return nearestSql(query, Prisma.sql`t.model_id AS "modelId",
      t.embedding::${cast} <=> ${vectorText(query.vector)}::${cast} AS distance`, textRows(query));
}

// A photo list ranks catalogue photos, a text list model texts
export type ListKind = "photo" | "text";

// The candidates of a list, counted up to upTo + 1: the count stops once the list would go through the index anyway
export function countCandidatesSql(kind: ListKind, query: CandidateQuery, upTo: number): Prisma.Sql {
  const rows = kind === "photo" ? photoRows(query) : textRows(query);
  return Prisma.sql`SELECT count(*)::integer AS candidates FROM (SELECT 1 ${rows} LIMIT ${upTo + 1}) c`;
}

// The driver's SQLSTATE of a failed raw query, under the error's meta
function sqlState(error: unknown): unknown {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const adapterError = error.meta?.driverAdapterError;
  const cause = isRecord(adapterError) ? adapterError.cause : undefined;
  return isRecord(cause) ? cause.originalCode : undefined;
}

// A transaction past Prisma's 5 s: the next step of it, the rollback of a query that ran past its statement_timeout too,
// fails with this in place of the query's own error, so on prod such a search answered 500 (2027-01-01, docs
// «Пошук»). How long it took, in ms; undefined for another error: a transaction that never began has the same code and no
// time taken.
function expiredAfterMs(error: unknown): number | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== TRANSACTION_ERROR_CODE) return undefined;
  return typeof error.meta?.timeTaken === "number" ? error.meta.timeTaken : undefined;
}

// One query of a list in a transaction of its own, so its settings hold for it alone; the lists of a search run side
// by side, each within Prisma's 5 s for a transaction. The catalogue reads its pages so too (src/catalog/store.ts)
export async function readInTransaction<T>(db: PrismaClient, settings: Prisma.Sql, query: Prisma.Sql): Promise<T[]> {
  try {
    const [, rows] = await db.$transaction([db.$queryRaw(settings), db.$queryRaw<T[]>(query)]);
    return rows;
  } catch (error) {
    if (sqlState(error) === STATEMENT_TIMEOUT_CODE) throw new SearchTimedOut("a query of the search ran past its statement_timeout");
    const expiredMs = expiredAfterMs(error);
    if (expiredMs !== undefined) throw new SearchTimedOut(`a query of the search ran past the time of its transaction (${expiredMs} ms)`);
    throw error;
  }
}

export function readNearestPhotos(db: PrismaClient, query: NearestQuery): Promise<PhotoHit[]> {
  return readInTransaction<PhotoHit>(db, scanSettings(query, "photo"), nearestPhotosSql(query));
}

export function readNearestTexts(db: PrismaClient, query: NearestQuery): Promise<TextHit[]> {
  return readInTransaction<TextHit>(db, scanSettings(query, "text"), nearestTextsSql(query));
}

// At most upTo + 1; SearchTimedOut past COUNT_TIMEOUT
export async function countCandidates(db: PrismaClient, kind: ListKind, query: CandidateQuery, upTo: number):
  Promise<number> {
  const [row] = await readInTransaction<{ candidates: unknown }>(db, serialSettings(COUNT_TIMEOUT),
    countCandidatesSql(kind, query, upTo));
  const candidates = row?.candidates;
  if (typeof candidates !== "number" || !Number.isInteger(candidates)) {
    throw new Error(`the count of ${kind} candidates returned ${JSON.stringify(row)}`);
  }
  return candidates;
}

export interface ModelRow {
  id: number;
  sourceCode: string;
  sourceName: string;
  sourceKind: SourceKind;
  // A competitor's page and when the collection service last saw it, as it gives them (src/competitors/normalize.ts)
  ownPageUrl: string | null;
  seenAt: string | null;
  // The product's own price terms (src/competitors/supplier-codes.ts, priceTermsOf)
  ownPriceTerms: string | null;
  // The source's source_settings.discount_percent (src/competitors/online-discount.ts, onlineDiscountOf)
  savedDiscount: number | null;
  code: string;
  // The feed's own id of the model, for its supplier page (src/suppliers/page-url.ts)
  externalId: string | null;
  name: string | null;
  category: unknown;
  textLanguage: TextLanguage;
  categoryLanguage: TextLanguage;
  coverPhotoUrl: string | null;
  coverThumbSha256: string | null;
}

export interface VariantRow {
  // Read by the search only (src/search/color-photos.ts), never sent to the screen
  id: number;
  modelId: number;
  sku: string;
  externalId: string | null;
  // The colour shown (src/catalog/shown-texts.ts)
  color: string | null;
  // The colour the colour groups read (src/search/colors.ts): English, a competitor's German until its import has the
  // English
  groupColor: string | null;
  size: string | null;
  inStock: number | null;
  nextArrivalDate: string | null;
  nextArrivalQuantity: number | null;
  // The primary price as text (numeric(12,4)), never a float
  price: string | null;
  currency: string | null;
  // From how many pieces the primary price holds: over 1 where the price list starts at a larger lot (e.g. Macma)
  priceMinQuantity: number | null;
  // The primary price's further steps: its kind and currency from larger lots, ascending; empty where the price does not
  // depend on the quantity (the screen's run size, 2026-12-07)
  priceSteps: PriceStep[];
  offer: OfferKind | null;
  // The price without the supplier's promotion, from the primary price's lot and in its currency, as text; null: none
  // (Blue Collection writes it beside a current promotion, decision 2026-12-07)
  regularPrice: string | null;
}

export interface PriceStep {
  minQuantity: number;
  // numeric(12,4) as text, as the primary price
  amount: string;
}

export interface PhotoRow {
  id: number;
  url: string;
  urlLarge: string | null;
  thumbSha256: string | null;
  skus: string[];
}

// The models found, at most the search's limit, still active (an import may deactivate one between the reads); the
// cover is the first photo in the search (by variant position), one that failed last, and a photo of no active variant
// only when the model has no other (11 Makito models on prod 2026-12-06 had no cover so). The texts in German where the
// source gives it (src/catalog/shown-texts.ts), as in the catalogue. A competitor's cover is the first photo with our
// copy, the only one a card shows (shownPhotos, results.ts).
export async function readModels(db: PrismaClient, modelIds: number[]): Promise<ModelRow[]> {
  if (!modelIds.length) return [];
  return db.$queryRaw<ModelRow[]>`
    SELECT m.id, s.code AS "sourceCode", s.name AS "sourceName", s.kind::text AS "sourceKind",
      m.attributes->>'pageUrl' AS "ownPageUrl", m.attributes->>'seenAt' AS "seenAt",
      m.attributes->>'priceTerms' AS "ownPriceTerms", ss.discount_percent::integer AS "savedDiscount", m.code, m.external_id AS "externalId",
      ${shownText("m.name")} AS name, ${shownPath("m.category")} AS category, ${shownLanguage("m.name")} AS "textLanguage",
      ${shownPathLanguage("m.category")} AS "categoryLanguage", cover.url AS "coverPhotoUrl", cover.thumb_sha256 AS "coverThumbSha256"
    FROM product_model m JOIN source s ON s.id = m.source_id LEFT JOIN source_settings ss ON ss.source_id = s.id
    LEFT JOIN LATERAL (
      SELECT p.url, p.thumb_sha256 FROM photo p
      LEFT JOIN LATERAL (SELECT min(pv.position) AS position FROM photo_variant pv JOIN variant v ON v.id = pv.variant_id
        WHERE pv.photo_id = p.id AND v.is_active) shown ON true
      WHERE p.model_id = m.id AND p.is_active AND (s.kind = 'supplier' OR p.thumb_sha256 IS NOT NULL)
      ORDER BY ${FAILED_PHOTO_LAST}, shown.position NULLS LAST, p.position, p.id LIMIT 1) cover ON true
    WHERE m.id IN (SELECT jsonb_array_elements_text(${jsonParam(modelIds)}::jsonb)::integer) AND m.is_active`;
}

export interface FactsRow {
  id: number;
  volumeMl: number | null;
  materials: string[];
  sizesCm: number[];
  printTechniques: string[];
  sheets: number | null;
  gsm: number | null;
  priceEur: number | null;
}

// What the catalogue says of product_model m, and its row as the conditions take it (src/search/conditions.ts). The price
// is a read of its own for each model, so thousands of them leave it out where nothing asks it (hasPrice)
export const factColumns = (hasPrice: boolean) => Prisma.sql`m.id, m.volume_ml AS "volumeMl", coalesce(m.materials, '{}') AS materials,
  coalesce(m.sizes_cm, '{}')::float8[] AS "sizesCm", coalesce(m.print_techniques, '{}') AS "printTechniques", m.sheets, m.gsm,
  ${hasPrice ? CARD_PRICE_EUR : Prisma.sql`NULL::float8`} AS "priceEur"`;

export function factsOf({ volumeMl, materials, sizesCm, printTechniques, sheets, gsm, priceEur }: FactsRow): ModelFacts {
  return {
    volumeMl, materials: materials.filter(isMaterialCode), sizesCm, printTechniques: printTechniques.filter(isPrintFact), sheets, gsm, priceEur,
  };
}

// What the conditions of a query are held against (src/search/conditions.ts): the models shown, for their cards, and
// with the demotion on the rows of its lists too; bounded by those
export async function readModelFacts(db: PrismaClient, modelIds: number[]): Promise<Map<number, ModelFacts>> {
  if (!modelIds.length) return new Map();
  const rows = await db.$queryRaw<FactsRow[]>`SELECT ${factColumns(true)} FROM product_model m WHERE m.id = ANY(${modelIds}::integer[])`;
  return new Map(rows.map((row) => [row.id, factsOf(row)]));
}

// The colour names of the given models' active variants; one read per search, bounded by the rows of its lists
export async function readModelColors(db: PrismaClient, modelIds: number[]): Promise<Map<number, string[]>> {
  if (!modelIds.length) return new Map();
  const rows = await db.$queryRaw<{ modelId: number; colors: string[] }[]>`
    SELECT v.model_id AS "modelId", array_agg(DISTINCT v.color->>'en') FILTER (WHERE v.color->>'en' IS NOT NULL) AS colors
    FROM variant v WHERE v.model_id = ANY(${modelIds}::integer[]) AND v.is_active GROUP BY v.model_id`;
  return new Map(rows.map(({ modelId, colors }) => [modelId, colors ?? []]));
}

// The given models that the categories cover, by the same mapping as the filter, or that any category covers (null);
// one read per search, bounded by the rows of its lists
export async function readModelsInCategories(db: PrismaClient, modelIds: number[], categoryIds: number[] | null):
  Promise<Set<number>> {
  if (!modelIds.length) return new Set();
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT m.id FROM product_model m WHERE m.id = ANY(${modelIds}::integer[]) AND ${inSharedCategories(categoryIds, "all")}`;
  return new Set(rows.map((row) => row.id));
}

export async function readSourceCodes(db: PrismaClient): Promise<string[]> {
  const rows = await db.$queryRaw<{ code: string }[]>`SELECT code FROM source`;
  return rows.map((row) => row.code);
}

export interface SharedCategoryCode {
  code: string;
  // One row per category the code stands for: its own id, or each of a group's; null for a group without categories
  categoryId: number | null;
}

// The active codes among those asked for, with their categories (a code the list does not have has no row)
export async function readSharedCategoryIds(db: PrismaClient, codes: string[]): Promise<SharedCategoryCode[]> {
  return db.$queryRaw<SharedCategoryCode[]>`
    SELECT g.code, c.id AS "categoryId" FROM category g
    LEFT JOIN category c ON c.is_active AND c.parent_id IS NOT NULL AND (c.id = g.id OR c.parent_id = g.id)
    WHERE g.is_active AND g.code IN (SELECT jsonb_array_elements_text(${jsonParam(codes)}::jsonb))`;
}

// Active variants of the models found, with fresh stock (none: inStock null), the primary price, its further steps and
// the price without a promotion: bounded by the models (tens of variants each, a few steps each and up to a few dozen at
// a competitor, by the price's unique index, which holds one regular price per lot). The colour shown in German where
// the source gives it; the colour groups read the English, a competitor's German until translated (stage 8).
export async function readVariants(db: PrismaClient, modelIds: number[], freshRuns: FreshRuns): Promise<VariantRow[]> {
  if (!modelIds.length) return [];
  return db.$queryRaw<VariantRow[]>`
    SELECT v.id, v.model_id AS "modelId", v.sku, v.external_id AS "externalId", ${shownText("v.color")} AS color,
      coalesce(v.color->>'en', v.color->>'de') AS "groupColor", v.size,
      st.in_stock AS "inStock",
      st.next_arrival_date::text AS "nextArrivalDate", st.next_arrival_quantity AS "nextArrivalQuantity",
      pr.amount::text AS price, pr.currency, pr.min_quantity AS "priceMinQuantity",
      coalesce(steps.list, '[]'::jsonb) AS "priceSteps", v.offer::text AS offer, rg.amount::text AS "regularPrice"
    FROM variant v
    LEFT JOIN stock st ON st.variant_id = v.id AND ${freshStock(freshRuns)}
    LEFT JOIN price pr ON pr.variant_id = v.id AND pr.is_primary AND pr.is_active
    LEFT JOIN price rg ON rg.variant_id = v.id AND rg.kind = 'regular' AND rg.min_quantity = pr.min_quantity
      AND rg.currency = pr.currency AND rg.is_active
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('minQuantity', ps.min_quantity, 'amount', ps.amount::text) ORDER BY ps.min_quantity) AS list
      FROM price ps
      WHERE ps.variant_id = v.id AND ps.kind = pr.kind AND ps.currency = pr.currency AND ps.is_active
        AND ps.min_quantity > pr.min_quantity
    ) steps ON true
    WHERE v.model_id IN (SELECT jsonb_array_elements_text(${jsonParam(modelIds)}::jsonb)::integer) AND v.is_active
    ORDER BY v.model_id, v.sku`;
}

// The matched photos with the variants (SKUs) that show them
export async function readPhotos(db: PrismaClient, photoIds: number[]): Promise<PhotoRow[]> {
  if (!photoIds.length) return [];
  return db.$queryRaw<PhotoRow[]>`
    SELECT p.id, p.url, p.url_large AS "urlLarge", p.thumb_sha256 AS "thumbSha256",
      array(SELECT v.sku FROM photo_variant pv JOIN variant v ON v.id = pv.variant_id
        WHERE pv.photo_id = p.id AND v.is_active ORDER BY v.sku) AS skus
    FROM photo p WHERE p.id IN (SELECT jsonb_array_elements_text(${jsonParam(photoIds)}::jsonb)::integer)`;
}

export interface SourceOption {
  code: string;
  name: string;
  // The search and the catalogue list the sources of their scope (src/search/scope.ts)
  kind: SourceKind;
  // false: no active variant has fresh stock, so minStock leaves out every model of the source (Macma and Easy Gifts
  // till their stock files, 2026-12-07)
  hasStock: boolean;
}

export interface CategoryOption {
  source: string;
  path: string[];
  models: number;
}

export interface SharedCategoryOption {
  code: string;
  name: CategoryName;
  // Active models of the suppliers, and of the competitors: the screen counts those of its scope
  models: number;
  competitorModels: number;
}

export interface SharedGroupOption extends SharedCategoryOption {
  categories: SharedCategoryOption[];
}

interface SharedCategoryRow extends SharedCategoryOption {
  // null for a group
  groupCode: string | null;
}

// The rows come groups first, then categories in their groups' order; a group counts its categories' models (a model
// is in one category at most)
export function sharedCategoryTree(rows: SharedCategoryRow[]): SharedGroupOption[] {
  const groups = new Map<string, SharedGroupOption>();
  for (const { groupCode, ...option } of rows) {
    if (groupCode === null) {
      groups.set(option.code, { ...option, models: 0, competitorModels: 0, categories: [] });
      continue;
    }
    const group = groups.get(groupCode);
    if (!group) continue;
    group.categories.push(option);
    group.models += option.models;
    group.competitorModels += option.competitorModels;
  }
  return [...groups.values()];
}

function pathOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
}

export interface FilterOptions {
  sources: SourceOption[];
  categories: CategoryOption[];
  sharedCategories: SharedGroupOption[];
  // The suppliers' paths of active models that no mapping covers (WORKER=categories reports them too); [] for no
  // English category
  unmappedCategories: CategoryOption[];
}

interface PathCountRow {
  source: string;
  kind: SourceKind;
  // A competitor's: null, its German path maps to no category (its category is its model's, model_category)
  path: unknown;
  // null: no mapping covers the path
  categoryId: number | null;
  models: number;
}

type CategoryListRow = Omit<SharedCategoryRow, "models" | "competitorModels"> & { id: number };

function modelsByCategory(paths: PathCountRow[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const row of paths) {
    if (row.categoryId !== null) counts.set(row.categoryId, (counts.get(row.categoryId) ?? 0) + row.models);
  }
  return counts;
}

// One count of active models per source path serves the three lists, so product_model is read once
export function filterOptions(sources: SourceOption[], categoryRows: CategoryListRow[], paths: PathCountRow[]):
  FilterOptions {
  const suppliers = paths.filter((row) => row.kind === "supplier");
  const [ofSuppliers, ofCompetitors] = [modelsByCategory(suppliers), modelsByCategory(paths.filter((row) => row.kind === "competitor"))];
  const option = ({ source, path, models }: PathCountRow) => ({ source, path: pathOf(path), models });
  return {
    sources,
    categories: suppliers.filter((row) => Array.isArray(row.path)).map(option),
    sharedCategories: sharedCategoryTree(categoryRows.map(({ id, ...row }) => ({
      ...row, models: ofSuppliers.get(id) ?? 0, competitorModels: ofCompetitors.get(id) ?? 0,
    }))),
    unmappedCategories: suppliers.filter((row) => row.categoryId === null).map(option),
  };
}

// For the filters: sources, the English category paths of the suppliers' active models and the shared categories, with
// counts of active models (hundreds of rows). A source has stock by the same fresh rows as the minStock filter (45 ms,
// 2026-11-06). A competitor's path is German: its models count in the category given to each (model_category).
export async function readOptions(db: PrismaClient): Promise<FilterOptions> {
  const freshRuns = await readFreshRuns(db);
  const [sources, categoryRows, paths] = await Promise.all([
    db.$queryRaw<SourceOption[]>`
      SELECT s.code, s.name, s.kind::text AS kind, EXISTS (SELECT 1 FROM variant v JOIN stock st ON st.variant_id = v.id
        WHERE v.source_id = s.id AND v.is_active AND ${freshStock(freshRuns)}) AS "hasStock"
      FROM source s ORDER BY s.code`,
    db.$queryRaw<CategoryListRow[]>`
      SELECT c.id, c.code, p.code AS "groupCode", c.name
      FROM category c LEFT JOIN category p ON p.id = c.parent_id
      WHERE c.is_active ORDER BY p.position NULLS FIRST, c.position`,
    db.$queryRaw<PathCountRow[]>`
      SELECT s.code AS source, s.kind::text AS kind, m.category->'en' AS path,
        coalesce(sc.category_id, mc.category_id) AS "categoryId", count(*)::integer AS models
      FROM product_model m JOIN source s ON s.id = m.source_id
      LEFT JOIN source_category sc ON s.kind = 'supplier' AND sc.source_id = m.source_id AND sc.path = m.category->'en'
      LEFT JOIN model_category mc ON s.kind = 'competitor' AND mc.model_id = m.id
      WHERE m.is_active
      GROUP BY 1, 2, 3, 4 ORDER BY 1, 3`,
  ]);
  return filterOptions(sources, categoryRows, paths);
}
