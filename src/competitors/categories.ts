// WORKER=competitor-categories (docs/integrations.md, «Конкуренти», decision of the owner 2026-11-30): the shared
// category of each active competitor's model, in model_category. A model paired
// with a supplier's by code, EAN or a person's word takes that supplier's model's category (method code). Any other takes the category most of the nearest suppliers'
// models are in, by the text vectors (method nearest), when at least MIN_SHARE of them agree: no file of the
// competitors' breadcrumbs (1502 of them, some with the site's name, in a public repository) and no paid call.
// A dry run writes nothing and measures the nearest vote on the models the code settles, their own pairs left out.
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { ImportStopped } from "../import/errors.js";
import { findSource } from "../import/lock.js";
import { checkDatabase } from "../import/run.js";
import { jsonParam } from "../import/write.js";
import { SearchTimedOut } from "../search/errors.js";
import { DEFAULT_SEARCH_MODEL } from "../search/models.js";
import { indexSql, readInTransaction } from "../search/store.js";

// The nearest suppliers' models a model is held against, and the share of them that must agree
export const NEIGHBOURS = 10;
export const MIN_SHARE = 0.5;
// Models per query: each walks the index for its NEIGHBOURS, a few ms; on a warm cache a query stays well inside the 5 s
// a Prisma transaction holds (readInTransaction), as measured on the photo measurement's (about 40 ms a model)
const MODELS_PER_QUERY = 50;
// Tries of one such query. The first of a run find the index out of the database's file cache and read it from disk past
// their timeout (prod, two runs of 2027-01-01: the first source, then the first two, the rest passed); what a try has
// read stays in the cache for the next. Nobody waits for the answer here, so a run does not give up as a search does.
export const READ_TRIES = 5;
// A run that would remove more of a source's rows stops before writing (the import's and the categories' 20%)
const MASS_REMOVAL_SHARE = 0.2;
// The pairs of disagreeing categories printed by the measurement, the most frequent first
const MAX_LISTED_PAIRS = 10;
const PERCENT = 100;

export type CategoryMethod = "code" | "nearest";

export interface CategoryChoice {
  modelId: number;
  categoryId: number;
  method: CategoryMethod;
  // The share of the votes the category got
  share: number;
}

// The category most of the votes name, ties to the one voted first (the nearer); null without votes
export function vote(categoryIds: number[]): { categoryId: number; share: number } | null {
  const counts = new Map<number, number>();
  for (const id of categoryIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  let best: [number, number] | undefined;
  for (const entry of counts) if (!best || entry[1] > best[1]) best = entry;
  return best ? { categoryId: best[0], share: best[1] / categoryIds.length } : null;
}

interface CodeRow {
  modelId: number;
  categoryId: number;
  models: number;
}

// The category of the suppliers' models each competitor's model is paired with, by code, EAN or hand; several pairs vote by models,
// a tie to the smaller id (in practice a code names one model: none of 6498 pairs disagreed, 2026-11-30)
export function codeChoices(rows: CodeRow[]): Map<number, CategoryChoice> {
  const byModel = Map.groupBy(rows, (row) => row.modelId);
  const choices = new Map<number, CategoryChoice>();
  for (const [modelId, own] of byModel) {
    const total = own.reduce((sum, row) => sum + row.models, 0);
    const [top] = own.toSorted((a, b) => b.models - a.models || a.categoryId - b.categoryId);
    if (top) choices.set(modelId, { modelId, categoryId: top.categoryId, method: "code", share: top.models / total });
  }
  return choices;
}

async function readCodeRows(db: PrismaClient, sourceId: number): Promise<CodeRow[]> {
  return db.$queryRaw<CodeRow[]>`
    SELECT cm.competitor_model_id AS "modelId", sc.category_id AS "categoryId", count(*)::integer AS models
    FROM competitor_match cm
    JOIN product_model m ON m.id = cm.competitor_model_id AND m.source_id = ${sourceId} AND m.is_active
    JOIN product_model sm ON sm.id = cm.model_id
    JOIN source_category sc ON sc.source_id = sm.source_id AND sc.path = sm.category->'en'
    GROUP BY 1, 2`;
}

async function readModelsWithText(db: PrismaClient, sourceId: number): Promise<number[]> {
  const { name } = indexSql(DEFAULT_SEARCH_MODEL);
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT m.id FROM product_model m JOIN text_embedding t ON t.model_id = m.id AND t.embedding_model = ${name}
    WHERE m.source_id = ${sourceId} AND m.is_active ORDER BY m.id`;
  return rows.map((row) => row.id);
}

// Through the model's HNSW index, as a search's list: relaxed order sorted again here, sorting off so the planner takes
// the index for each model's ORDER BY distance LIMIT; the photo measurement's too (photo-match.ts)
export const NEAREST_SCAN_SETTINGS = Prisma.sql`SELECT set_config('hnsw.ef_search', '100', true),
  set_config('hnsw.iterative_scan', 'relaxed_order', true), set_config('hnsw.max_scan_tuples', '20000', true),
  set_config('enable_sort', 'off', true), set_config('statement_timeout', '4s', true)`;

// The categories of the NEIGHBOURS suppliers' models nearest to each model's text, nearest first. withoutPairs: the
// supplier's models the competitor's model is paired with stay out, so a measurement does not find the same
// product it already knows.
async function readNearestCategories(db: PrismaClient, modelIds: number[], withoutPairs: boolean):
  Promise<Map<number, number[]>> {
  const { name, cast } = indexSql(DEFAULT_SEARCH_MODEL);
  const rows = await readInTransaction<{ modelId: number; categoryId: number; distance: number }>(db, NEAREST_SCAN_SETTINGS, Prisma.sql`
    SELECT q.model_id AS "modelId", nn.category_id AS "categoryId", nn.distance
    FROM text_embedding q
    CROSS JOIN LATERAL (
      SELECT sc.category_id, t.embedding::${cast} <=> q.embedding::${cast} AS distance
      FROM text_embedding t
      JOIN product_model sm ON sm.id = t.model_id AND sm.is_active
      JOIN source s ON s.id = sm.source_id AND s.kind = 'supplier'
      JOIN source_category sc ON sc.source_id = sm.source_id AND sc.path = sm.category->'en'
      WHERE t.embedding_model = ${name} AND NOT (${withoutPairs} AND EXISTS (SELECT 1 FROM competitor_match cm
        WHERE cm.competitor_model_id = q.model_id AND cm.model_id = sm.id))
      ORDER BY distance LIMIT ${NEIGHBOURS}) nn
    WHERE q.embedding_model = ${name} AND q.model_id = ANY(${modelIds}::integer[])`);
  const nearest = new Map<number, number[]>();
  for (const [modelId, own] of Map.groupBy(rows, (row) => row.modelId)) {
    nearest.set(modelId, own.toSorted((a, b) => a.distance - b.distance).map((row) => row.categoryId));
  }
  return nearest;
}

async function readAgainOnTimeout<T>(read: () => Promise<T>, signal: AbortSignal, log: (line: string) => void): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    signal.throwIfAborted();
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof SearchTimedOut) || tries >= READ_TRIES) throw error;
      log(`reading the nearest models again, try ${tries} of ${READ_TRIES} failed: ${error.message}`);
    }
  }
}

export async function nearestChoices(db: PrismaClient, modelIds: number[], withoutPairs: boolean, signal: AbortSignal,
  log: (line: string) => void): Promise<Map<number, CategoryChoice>> {
  const choices = new Map<number, CategoryChoice>();
  for (let start = 0; start < modelIds.length; start += MODELS_PER_QUERY) {
    const batch = modelIds.slice(start, start + MODELS_PER_QUERY);
    const nearest = await readAgainOnTimeout(() => readNearestCategories(db, batch, withoutPairs), signal, log);
    for (const [modelId, categoryIds] of nearest) {
      const result = vote(categoryIds);
      if (result) choices.set(modelId, { modelId, ...result, method: "nearest" });
    }
  }
  return choices;
}

export interface Measurement {
  // Models the code settles, those the vote reached MIN_SHARE on, and how many of those it put in the code's category
  // and in its group
  settled: number;
  voted: number;
  sameCategory: number;
  sameGroup: number;
  // Of every vote, whatever its share
  sameCategoryAnyShare: number;
  pairs: { code: number; nearest: number; models: number }[];
}

// The nearest vote against the code's category, on the models the code settles; groupOf gives a category's group
export function measure(byCode: Map<number, CategoryChoice>, byNearest: Map<number, CategoryChoice>,
  groupOf: (categoryId: number) => number | undefined): Measurement {
  const result: Measurement = { settled: byCode.size, voted: 0, sameCategory: 0, sameGroup: 0, sameCategoryAnyShare: 0, pairs: [] };
  const pairs = new Map<string, { code: number; nearest: number; models: number }>();
  for (const [modelId, code] of byCode) {
    const nearest = byNearest.get(modelId);
    if (!nearest) continue;
    if (nearest.categoryId === code.categoryId) result.sameCategoryAnyShare += 1;
    if (nearest.share < MIN_SHARE) continue;
    result.voted += 1;
    if (nearest.categoryId === code.categoryId) {
      result.sameCategory += 1;
      result.sameGroup += 1;
      continue;
    }
    if (groupOf(nearest.categoryId) === groupOf(code.categoryId)) result.sameGroup += 1;
    const key = `${code.categoryId}>${nearest.categoryId}`;
    const pair = pairs.get(key) ?? { code: code.categoryId, nearest: nearest.categoryId, models: 0 };
    pair.models += 1;
    pairs.set(key, pair);
  }
  result.pairs = [...pairs.values()].toSorted((a, b) => b.models - a.models).slice(0, MAX_LISTED_PAIRS);
  return result;
}

export function percent(part: number, whole: number): string {
  return whole ? `${((part / whole) * PERCENT).toFixed(1)}%` : "-";
}

function measurementLines(code: string, m: Measurement, codeOf: (categoryId: number) => string): string[] {
  return [
    `${code}: nearest vote on ${m.settled} models the code settles (their pairs left out): reaches ${MIN_SHARE} on`
      + ` ${m.voted} (${percent(m.voted, m.settled)}); of those the code's category ${percent(m.sameCategory, m.voted)},`
      + ` its group ${percent(m.sameGroup, m.voted)}; at any share the code's category ${percent(m.sameCategoryAnyShare, m.settled)}`,
    ...m.pairs.map((pair) => `${code}:   code ${codeOf(pair.code)}, nearest ${codeOf(pair.nearest)}: ${pair.models} models`),
  ];
}

interface CategoryRow {
  id: number;
  code: string;
  parentId: number | null;
}

// Rewrites a source's rows: a model no longer chosen loses its row, the others take their choice. One statement each,
// in one transaction; updated_at moves only with the category.
async function writeChoices(db: PrismaClient, sourceId: number, choices: CategoryChoice[]): Promise<{ removed: number; written: number }> {
  const rows = jsonParam(choices.map((choice) => ({
    model_id: choice.modelId, category_id: choice.categoryId, method: choice.method, share: choice.share,
  })));
  const [removed, written] = await db.$transaction([
    db.$executeRaw`DELETE FROM model_category mc USING product_model m
      WHERE m.id = mc.model_id AND m.source_id = ${sourceId}
        AND mc.model_id NOT IN (SELECT (x->>'model_id')::integer FROM jsonb_array_elements(${rows}::jsonb) x)`,
    db.$executeRaw`INSERT INTO model_category AS t (model_id, category_id, method, share)
      SELECT x.model_id, x.category_id, x.method::category_method, x.share
      FROM jsonb_to_recordset(${rows}::jsonb) AS x(model_id integer, category_id integer, method text, share real)
      ON CONFLICT (model_id) DO UPDATE SET category_id = excluded.category_id, method = excluded.method,
        share = excluded.share,
        updated_at = CASE WHEN t.category_id IS DISTINCT FROM excluded.category_id THEN now() ELSE t.updated_at END
      WHERE (t.category_id, t.method, t.share) IS DISTINCT FROM (excluded.category_id, excluded.method, excluded.share)`,
  ]);
  return { removed, written };
}

export interface CompetitorCategoryOptions {
  codes: string[];
  isDryRun: boolean;
  allowMassRemoval: boolean;
  signal: AbortSignal;
  log: (line: string) => void;
}

async function runSource(db: PrismaClient, code: string, sourceId: number, categories: CategoryRow[],
  options: CompetitorCategoryOptions): Promise<void> {
  const { log, signal } = options;
  const byId = new Map(categories.map((row) => [row.id, row]));
  const codeOf = (id: number) => byId.get(id)?.code ?? String(id);
  const groupOf = (id: number) => byId.get(id)?.parentId ?? undefined;
  const byCode = codeChoices(await readCodeRows(db, sourceId));
  const withText = await readModelsWithText(db, sourceId);
  const logSlow = (line: string) => log(`${code}: ${line}`);
  if (options.isDryRun) {
    const settled = withText.filter((id) => byCode.has(id));
    const measured = await nearestChoices(db, settled, true, signal, logSlow);
    for (const line of measurementLines(code, measure(byCode, measured, groupOf), codeOf)) log(line);
  }
  const byNearest = await nearestChoices(db, withText.filter((id) => !byCode.has(id)), false, signal, logSlow);
  const nearest = [...byNearest.values()].filter((choice) => choice.share >= MIN_SHARE);
  // In the models' order, so two runs write their rows alike and lock them in one order
  const choices = [...byCode.values(), ...nearest].sort((one, other) => one.modelId - other.modelId);
  const existing = await db.$queryRaw<{ modelId: number }[]>`
    SELECT mc.model_id AS "modelId" FROM model_category mc JOIN product_model m ON m.id = mc.model_id
    WHERE m.source_id = ${sourceId}`;
  const [count] = await db.$queryRaw<{ models: number }[]>`
    SELECT count(*)::integer AS models FROM product_model WHERE source_id = ${sourceId} AND is_active`;
  const models = count?.models ?? 0;
  const chosen = new Set(choices.map((choice) => choice.modelId));
  const toRemove = existing.filter((row) => !chosen.has(row.modelId)).length;
  log(`${code}: ${models} active models: by code ${byCode.size}, by nearest ${nearest.length} (of ${byNearest.size}`
    + ` voted, ${withText.length} with a text vector), none ${models - choices.length}; rows now ${existing.length},`
    + ` to remove ${toRemove}`);
  if (options.isDryRun) {
    log(`${code}: dry run, nothing written`);
    return;
  }
  if (toRemove > existing.length * MASS_REMOVAL_SHARE && !options.allowMassRemoval) {
    throw new ImportStopped(`${code}: ${toRemove} of ${existing.length} rows would be removed, over`
      + ` ${MASS_REMOVAL_SHARE * PERCENT}%: nothing written; --allow-mass-removal lets it through`);
  }
  const { removed, written } = await writeChoices(db, sourceId, choices);
  log(`${code}: rows removed ${removed}, written or changed ${written}`);
}

export async function runCompetitorCategories(db: PrismaClient, options: CompetitorCategoryOptions): Promise<boolean> {
  await checkDatabase(db, options.log);
  const categories = await db.$queryRaw<CategoryRow[]>`SELECT id, code, parent_id AS "parentId" FROM category`;
  let isOk = true;
  for (const code of options.codes) {
    options.signal.throwIfAborted();
    const sourceId = await findSource(db, code);
    if (sourceId === null) {
      options.log(`${code}: not imported, nothing to place`);
      continue;
    }
    try {
      await runSource(db, code, sourceId, categories, options);
    } catch (error) {
      if (options.signal.aborted) throw error;
      isOk = false;
      options.log(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return isOk;
}
