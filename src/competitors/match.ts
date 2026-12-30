// The matching after a competitor's import (docs/integrations.md, «Конкуренти», decisions 2026-11-30, 2026-12-28 and
// 2026-12-30): an active product of the competitor is paired with a supplier's active model
// - by code: its page names one of our suppliers (supplierRef in the attributes of the product or of its variants,
//   written by its adapter), and the model has that code, or a variant with that SKU (Inspirion's "56-1102166");
// - by EAN, only for a product no code paired: one of its variants has the EAN of a supplier's variant. On competitor-b's
//   local data the two agreed on all 2588 products that both paired (2026-12-28);
// - by hand: a person said they are the same product (src/competitors/match-decisions.ts).
// A person's word is the last: a pair they took off stays off whatever the code or the EAN says. No vectors and no paid
// call. A run brings the competitor's pairs to what its pages and the decisions say now: a pair nothing gives is removed,
// a new one added, the rest keep their created_at, the day they were first found.
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { MatchMethod } from "../generated/prisma/enums.js";
import { jsonParam } from "../import/write.js";

// A run that keeps under half of at least this many pairs is a warning: the suppliers' codes or the competitor's pages
// changed under the matching
const COLLAPSE_FROM_PAIRS = 100;
// No other lock of this database uses it (src/search/journal-store.ts and src/price-comparisons/collection.ts have theirs)
const PAIRS_LOCK_KEY = 20_261_231;
// Some 10 thousand pairs of one competitor are written in under a second
const WRITE_TIMEOUT_MS = 60_000;

export interface Pair {
  competitorModelId: number;
  // The supplier's model
  modelId: number;
}

export interface FoundPair extends Pair {
  method: MatchMethod;
}

export interface PairDecision extends Pair {
  isSame: boolean;
}

// Pairs of a competitor's product and a supplier's model
export interface PairCounts {
  byCode: number;
  byEan: number;
}

export interface MatchCounts {
  // Active products that name a supplier of ours
  named: number;
  // Products with a pair after the run, by any method
  matched: number;
  pairs: PairCounts;
  before: PairCounts;
  // Pairs only a person's word gives
  manual: number;
  // Pairs no run had found; one whose method changed is not among them
  added: number;
  removed: number;
}

// One change of the pairs at a time: a person's decision made while an import writes them would otherwise be missed by
// that import and undone by its write
export function withPairsLocked<T>(db: PrismaClient, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PAIRS_LOCK_KEY}::bigint)`;
    return work(tx);
  }, { timeout: WRITE_TIMEOUT_MS });
}

const keyOf = ({ competitorModelId, modelId }: Pair): string => `${competitorModelId}:${modelId}`;

// The pairs a competitor has: found holds every pair the codes give and every one the EANs give
export function wantedPairs(found: FoundPair[], decisions: PairDecision[]): FoundPair[] {
  const refused = new Set(decisions.filter((decision) => !decision.isSame).map(keyOf));
  const left = found.filter((pair) => !refused.has(keyOf(pair)));
  const byCode = left.filter((pair) => pair.method === "code");
  // A code taken off as wrong leaves the product to its EAN
  const withCode = new Set(byCode.map((pair) => pair.competitorModelId));
  const byEan = left.filter((pair) => pair.method === "ean" && !withCode.has(pair.competitorModelId));
  const given = new Set([...byCode, ...byEan].map(keyOf));
  const byHand = decisions.filter((decision) => decision.isSame && !given.has(keyOf(decision)))
    .map(({ competitorModelId, modelId }): FoundPair => ({ competitorModelId, modelId, method: "manual" }));
  return [...byCode, ...byEan, ...byHand];
}

export interface PairChanges {
  removed: Pair[];
  // The new pairs and those whose method is another now
  written: FoundPair[];
  added: number;
}

export function pairChanges(held: FoundPair[], wanted: FoundPair[]): PairChanges {
  const heldMethods = new Map(held.map((pair) => [keyOf(pair), pair.method]));
  const wantedKeys = new Set(wanted.map(keyOf));
  return {
    removed: held.filter((pair) => !wantedKeys.has(keyOf(pair))),
    written: wanted.filter((pair) => heldMethods.get(keyOf(pair)) !== pair.method),
    added: wanted.filter((pair) => !heldMethods.has(keyOf(pair))).length,
  };
}

const countOf = (pairs: FoundPair[]): PairCounts => ({
  byCode: pairs.filter((pair) => pair.method === "code").length, byEan: pairs.filter((pair) => pair.method === "ean").length,
});

// own_variant: the active variants of the source's active models; named: its models with the supplier's code on them
const namedSql = (sourceId: number): Prisma.Sql => Prisma.sql`
  own_variant AS MATERIALIZED (
    SELECT v.model_id AS id, v.ean, v.attributes->'supplierRef' AS ref
    FROM variant v JOIN product_model c ON c.id = v.model_id
    WHERE c.source_id = ${sourceId} AND c.is_active AND v.is_active
  ), named AS (
    SELECT c.id, c.attributes->'supplierRef' AS ref FROM product_model c
    WHERE c.source_id = ${sourceId} AND c.is_active AND c.attributes ? 'supplierRef'
    UNION
    SELECT id, ref FROM own_variant WHERE ref IS NOT NULL
  )`;

async function countNamed(db: PrismaClient, sourceId: number): Promise<number> {
  const [row] = await db.$queryRaw<{ named: number }[]>`
    WITH ${namedSql(sourceId)} SELECT count(DISTINCT id)::integer AS named FROM named`;
  if (!row) throw new Error("the matching returned no counts");
  return row.named;
}

// Exact codes, so the unique (source_id, code) of product_model and (source_id, sku) of variant serve the joins. An EAN
// is compared as a GTIN of 14 digits: the same number is written with 12 (UPC) and 13
function findPairs(db: PrismaClient, sourceId: number): Promise<FoundPair[]> {
  return db.$queryRaw<FoundPair[]>`
    WITH ${namedSql(sourceId)}
    SELECT DISTINCT n.id AS "competitorModelId", t.id AS "modelId", 'code' AS method
    FROM named n
    JOIN source ss ON ss.code = n.ref->>'source' AND ss.kind = 'supplier'
    LEFT JOIN product_model m ON m.source_id = ss.id AND m.code = n.ref->>'code'
    LEFT JOIN variant v ON m.id IS NULL AND v.source_id = ss.id AND v.sku = n.ref->>'code'
    -- An inactive model is no pair: Axpol's codes of its Polish site, off since 2026-11-19, matched 607 pages
    JOIN product_model t ON t.id = coalesce(m.id, v.model_id) AND t.is_active
    UNION ALL
    SELECT DISTINCT o.id, t.id, 'ean'
    FROM own_variant o
    JOIN variant v ON lpad(v.ean, 14, '0') = lpad(o.ean, 14, '0') AND v.ean ~ '^[0-9]{12,14}$' AND v.is_active
    JOIN product_model t ON t.id = v.model_id AND t.is_active
    JOIN source ss ON ss.id = t.source_id AND ss.kind = 'supplier'
    WHERE o.ean ~ '^[0-9]{12,14}$'`;
}

async function writeChanges(tx: Prisma.TransactionClient, { removed, written }: PairChanges): Promise<void> {
  const keyColumns = ({ competitorModelId, modelId }: Pair) => ({ competitor_model_id: competitorModelId, model_id: modelId });
  if (removed.length) {
    await tx.$executeRaw`
      DELETE FROM competitor_match cm
      USING jsonb_to_recordset(${jsonParam(removed.map(keyColumns))}::jsonb) AS x(competitor_model_id integer, model_id integer)
      WHERE cm.competitor_model_id = x.competitor_model_id AND cm.model_id = x.model_id`;
  }
  if (written.length) {
    await tx.$executeRaw`
      INSERT INTO competitor_match (competitor_model_id, model_id, method)
      SELECT x.competitor_model_id, x.model_id, x.method::match_method
      FROM jsonb_to_recordset(${jsonParam(written.map((pair) => ({ ...keyColumns(pair), method: pair.method })))}::jsonb) AS x(competitor_model_id integer, model_id integer, method text)
      ON CONFLICT (competitor_model_id, model_id) DO UPDATE SET method = excluded.method`;
  }
}

export async function matchProducts(db: PrismaClient, sourceId: number): Promise<MatchCounts> {
  const named = await countNamed(db, sourceId);
  // Before the lock, which a person's decision waits for: the codes and the EANs do not depend on the decisions
  const found = await findPairs(db, sourceId);
  return withPairsLocked(db, async (tx) => {
    const select = { competitorModelId: true, modelId: true } as const;
    const held = await tx.competitorMatch.findMany({ where: { competitorModel: { sourceId } }, select: { ...select, method: true } });
    // A pair by hand, as the found ones, of active models only: its decision stays and gives it again once both are back.
    // A pair taken off, of any: a model that went off sale since findPairs is still among the found
    const decisions = await tx.competitorMatchDecision.findMany({
      where: { competitorModel: { sourceId }, OR: [{ isSame: false }, { competitorModel: { isActive: true }, model: { isActive: true } }] },
      select: { ...select, isSame: true },
    });
    const wanted = wantedPairs(found, decisions);
    const changes = pairChanges(held, wanted);
    await writeChanges(tx, changes);
    return {
      named, matched: new Set(wanted.map((pair) => pair.competitorModelId)).size, pairs: countOf(wanted), before: countOf(held),
      manual: wanted.filter((pair) => pair.method === "manual").length, added: changes.added, removed: changes.removed.length,
    };
  });
}

const hasCollapsed = (before: number, now: number): boolean => before >= COLLAPSE_FROM_PAIRS && now < before / 2;

// null, or why the run's pairs are worth a look. The codes are watched apart: the EANs may pair most of what they lose.
// The EANs alone are not: they give way to a code as soon as one is known. The pairs by hand say nothing of the pages
export function matchWarning({ pairs, before }: Pick<MatchCounts, "pairs" | "before">): string | null {
  if (hasCollapsed(before.byCode, pairs.byCode)) {
    return `pairs by code fell from ${before.byCode} to ${pairs.byCode}: the suppliers' codes or the competitor's pages changed`;
  }
  const all = pairs.byCode + pairs.byEan;
  const allBefore = before.byCode + before.byEan;
  return hasCollapsed(allBefore, all)
    ? `pairs by code and EAN fell from ${allBefore} to ${all}: the suppliers' EANs or the competitor's pages changed` : null;
}
