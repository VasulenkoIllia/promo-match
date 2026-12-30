// WORKER=competitor-photo-match (docs/integrations.md, «Конкуренти», decision of the owner 2026-11-30): whether nearly the
// same photo tells that a competitor sells a supplier's model when its page names no code. Measured, never written: on
// the competitor's models a code or an EAN already pairs, the supplier's model whose photo is nearest to one of theirs, and how
// often it is the paired one at each similarity. Reads the photo vectors only, so it runs after the embeddings, with no
// paid call; the owner decides from the numbers whether a card says «probably the same product».
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { IN_SCOPE, IN_SEARCH } from "../embeddings/store.js";
import { findSource } from "../import/lock.js";
import { checkDatabase } from "../import/run.js";
import { DEFAULT_SEARCH_MODEL } from "../search/models.js";
import { indexSql, readInTransaction } from "../search/store.js";
import { NEAREST_SCAN_SETTINGS, percent } from "./categories.js";

// The suppliers' photos nearest to each photo of a competitor's model in the search (3 a model, as the search compares)
const NEAREST_PHOTOS = 5;
// Models per query: each of their photos walks the index for its NEAREST_PHOTOS; 100 models took about 4.1 s on
// 2026-11-30, near the 5 s a Prisma transaction holds (readInTransaction), so a quarter of that
const MODELS_PER_QUERY = 25;
// The similarities the measurement is told at, the strictest first
export const THRESHOLDS = [0.98, 0.95, 0.92, 0.9, 0.85, 0.8] as const;

export interface NearestPhoto {
  competitorModelId: number;
  // The supplier's model the photo is of
  modelId: number;
  distance: number;
}

export interface BestMatch {
  competitorModelId: number;
  modelId: number;
  similarity: number;
}

// Each competitor's model with the supplier's model of the nearest photo of all its photos' nearest; a tie to the smaller
// id, so a run gives the same numbers
export function bestMatches(rows: NearestPhoto[]): BestMatch[] {
  const best = new Map<number, NearestPhoto>();
  for (const row of rows) {
    const known = best.get(row.competitorModelId);
    if (!known || row.distance < known.distance || (row.distance === known.distance && row.modelId < known.modelId)) {
      best.set(row.competitorModelId, row);
    }
  }
  return [...best.values()].map(({ competitorModelId, modelId, distance }) => ({ competitorModelId, modelId, similarity: 1 - distance }));
}

export interface ThresholdCount {
  threshold: number;
  // Models whose best similarity reaches the threshold, and those of them whose best is a paired model
  reached: number;
  paired: number;
}

export interface PhotoMatchMeasurement {
  // Paired models with a photo vector, and those whose best is a paired model at any similarity
  measured: number;
  paired: number;
  byThreshold: ThresholdCount[];
}

export function measurePhotoMatch(best: BestMatch[], pairs: Map<number, Set<number>>): PhotoMatchMeasurement {
  const isPaired = (match: BestMatch) => pairs.get(match.competitorModelId)?.has(match.modelId) ?? false;
  return {
    measured: best.length,
    paired: best.filter(isPaired).length,
    byThreshold: THRESHOLDS.map((threshold) => {
      const reached = best.filter((match) => match.similarity >= threshold);
      return { threshold, reached: reached.length, paired: reached.filter(isPaired).length };
    }),
  };
}

// Per threshold: how many paired models the photo reaches (the share it could tell), and how many of those it tells right
export function measurementLines(code: string, { measured, paired, byThreshold }: PhotoMatchMeasurement): string[] {
  return [
    `${code}: paired by code or EAN with a photo vector ${measured}; the nearest photo is of a paired model for ${paired} (${percent(paired, measured)})`,
    ...byThreshold.map(({ threshold, reached, paired: right }) => `${code}:   similarity >= ${threshold}: reached ${reached}`
      + ` (${percent(reached, measured)} of measured), the paired model ${right} (${percent(right, reached)} right)`),
  ];
}

// Without the pairs put by hand: a person picks a pair by its photo too, so the photo would be measured against itself
async function readPairs(db: PrismaClient, sourceId: number): Promise<Map<number, Set<number>>> {
  const rows = await db.$queryRaw<{ competitorModelId: number; modelId: number }[]>`
    SELECT cm.competitor_model_id AS "competitorModelId", cm.model_id AS "modelId"
    FROM competitor_match cm JOIN product_model c ON c.id = cm.competitor_model_id
    WHERE c.source_id = ${sourceId} AND c.is_active AND cm.method <> 'manual'`;
  const pairs = new Map<number, Set<number>>();
  for (const { competitorModelId, modelId } of rows) pairs.set(competitorModelId, (pairs.get(competitorModelId) ?? new Set()).add(modelId));
  return pairs;
}

// Through the model's HNSW index, as the search's photo lists, over the suppliers' active photos in the search
async function readNearestPhotos(db: PrismaClient, modelIds: number[]): Promise<NearestPhoto[]> {
  const { name, cast } = indexSql(DEFAULT_SEARCH_MODEL);
  return readInTransaction<NearestPhoto>(db, NEAREST_SCAN_SETTINGS, Prisma.sql`
    SELECT q.model_id AS "competitorModelId", nn.model_id AS "modelId", nn.distance
    FROM (SELECT p.model_id, e.embedding FROM photo_embedding e
      JOIN photo p ON p.id = e.photo_id JOIN product_model m ON m.id = p.model_id
      WHERE e.embedding_model = ${name} AND p.model_id = ANY(${modelIds}::integer[]) AND ${IN_SCOPE} AND ${IN_SEARCH}) q
    CROSS JOIN LATERAL (
      SELECT p.model_id, e.embedding::${cast} <=> q.embedding::${cast} AS distance
      FROM photo_embedding e
      JOIN photo p ON p.id = e.photo_id JOIN product_model m ON m.id = p.model_id JOIN source s ON s.id = m.source_id
      WHERE e.embedding_model = ${name} AND s.kind = 'supplier' AND ${IN_SCOPE} AND ${IN_SEARCH}
      ORDER BY distance LIMIT ${NEAREST_PHOTOS}) nn`);
}

export interface PhotoMatchOptions {
  codes: string[];
  signal: AbortSignal;
  log: (line: string) => void;
}

async function measureSource(db: PrismaClient, code: string, sourceId: number, options: PhotoMatchOptions): Promise<void> {
  const pairs = await readPairs(db, sourceId);
  const modelIds = [...pairs.keys()];
  const rows: NearestPhoto[] = [];
  for (let start = 0; start < modelIds.length; start += MODELS_PER_QUERY) {
    options.signal.throwIfAborted();
    rows.push(...await readNearestPhotos(db, modelIds.slice(start, start + MODELS_PER_QUERY)));
  }
  for (const line of measurementLines(code, measurePhotoMatch(bestMatches(rows), pairs))) options.log(line);
}

export async function runPhotoMatch(db: PrismaClient, options: PhotoMatchOptions): Promise<boolean> {
  await checkDatabase(db, options.log);
  let isOk = true;
  for (const code of options.codes) {
    options.signal.throwIfAborted();
    const sourceId = await findSource(db, code);
    if (sourceId === null) {
      options.log(`${code}: not imported, nothing to measure`);
      continue;
    }
    try {
      await measureSource(db, code, sourceId, options);
    } catch (error) {
      if (options.signal.aborted) throw error;
      isOk = false;
      options.log(`FAIL ${code}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return isOk;
}
