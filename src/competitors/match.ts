// The matching after a competitor's import (docs/integrations.md, «Конкуренти», decisions 2026-11-30 and 2026-12-28): an
// active product of the competitor is paired with a supplier's active model
// - by code: its page names one of our suppliers (supplierRef in the attributes of the product or of its variants,
//   written by its adapter), and the model has that code, or a variant with that SKU (Inspirion's "56-1102166");
// - by EAN, only for a product no code paired: one of its variants has the EAN of a supplier's variant. On competitor-b's
//   local data the two agreed on all 2588 products that both paired (2026-12-28).
// No vectors and no paid call. One statement brings the competitor's pairs of both methods to what its pages say now: a
// pair no page gives is removed, a new one added, the rest keep their created_at, the day they were first found.
import type { PrismaClient } from "../generated/prisma/client.js";

// A run that keeps under half of at least this many pairs is a warning: the suppliers' codes or the competitor's pages
// changed under the matching
const COLLAPSE_FROM_PAIRS = 100;

// Pairs of a competitor's product and a supplier's model
export interface PairCounts {
  byCode: number;
  byEan: number;
}

export interface MatchCounts {
  // Active products that name a supplier of ours
  named: number;
  // Products with a pair after the run, by either method
  matched: number;
  pairs: PairCounts;
  before: PairCounts;
  // Pairs no run had found; one whose method changed is not among them
  added: number;
  removed: number;
}

interface MatchRow {
  named: number;
  matched: number;
  byCode: number;
  byEan: number;
  byCodeBefore: number;
  byEanBefore: number;
  added: number;
  removed: number;
}

export async function matchProducts(db: PrismaClient, sourceId: number): Promise<MatchCounts> {
  // Exact codes, so the unique (source_id, code) of product_model and (source_id, sku) of variant serve the joins. An EAN
  // is compared as a GTIN of 14 digits: the same number is written with 12 (UPC) and 13. The last counts read the table
  // as it was before the statement
  const [row] = await db.$queryRaw<MatchRow[]>`
    WITH own_variant AS MATERIALIZED (
      SELECT v.model_id AS id, v.ean, v.attributes->'supplierRef' AS ref
      FROM variant v JOIN product_model c ON c.id = v.model_id
      WHERE c.source_id = ${sourceId} AND c.is_active AND v.is_active
    ), named AS (
      SELECT c.id, c.attributes->'supplierRef' AS ref FROM product_model c
      WHERE c.source_id = ${sourceId} AND c.is_active AND c.attributes ? 'supplierRef'
      UNION
      SELECT id, ref FROM own_variant WHERE ref IS NOT NULL
    ), by_code AS (
      SELECT DISTINCT n.id AS competitor_model_id, t.id AS model_id
      FROM named n
      JOIN source ss ON ss.code = n.ref->>'source' AND ss.kind = 'supplier'
      LEFT JOIN product_model m ON m.source_id = ss.id AND m.code = n.ref->>'code'
      LEFT JOIN variant v ON m.id IS NULL AND v.source_id = ss.id AND v.sku = n.ref->>'code'
      -- An inactive model is no pair: Axpol's codes of its Polish site, off since 2026-11-19, matched 607 pages
      JOIN product_model t ON t.id = coalesce(m.id, v.model_id) AND t.is_active
    ), by_ean AS (
      SELECT DISTINCT o.id AS competitor_model_id, t.id AS model_id
      FROM own_variant o
      JOIN variant v ON lpad(v.ean, 14, '0') = lpad(o.ean, 14, '0') AND v.ean ~ '^[0-9]{12,14}$' AND v.is_active
      JOIN product_model t ON t.id = v.model_id AND t.is_active
      JOIN source ss ON ss.id = t.source_id AND ss.kind = 'supplier'
      WHERE o.ean ~ '^[0-9]{12,14}$' AND NOT EXISTS (SELECT 1 FROM by_code c WHERE c.competitor_model_id = o.id)
    ), wanted AS (
      SELECT competitor_model_id, model_id, 'code'::match_method AS method FROM by_code
      UNION ALL
      SELECT competitor_model_id, model_id, 'ean'::match_method FROM by_ean
    ), held AS (
      SELECT cm.competitor_model_id, cm.model_id, cm.method
      FROM competitor_match cm JOIN product_model c ON c.id = cm.competitor_model_id AND c.source_id = ${sourceId}
    ), removed AS (
      DELETE FROM competitor_match cm USING held h
      WHERE cm.competitor_model_id = h.competitor_model_id AND cm.model_id = h.model_id AND cm.method IN ('code', 'ean')
        AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.competitor_model_id = cm.competitor_model_id AND w.model_id = cm.model_id)
      RETURNING 1
    ), written AS (
      INSERT INTO competitor_match (competitor_model_id, model_id, method)
      SELECT competitor_model_id, model_id, method FROM wanted
      ON CONFLICT (competitor_model_id, model_id) DO UPDATE SET method = excluded.method
        WHERE competitor_match.method <> excluded.method
    ), fresh AS (
      SELECT competitor_model_id, model_id FROM wanted EXCEPT SELECT competitor_model_id, model_id FROM held
    )
    SELECT (SELECT count(DISTINCT id) FROM named)::integer AS named,
      (SELECT count(DISTINCT competitor_model_id) FROM wanted)::integer AS matched,
      (SELECT count(*) FROM by_code)::integer AS "byCode", (SELECT count(*) FROM by_ean)::integer AS "byEan",
      (SELECT count(*) FROM held WHERE method = 'code')::integer AS "byCodeBefore",
      (SELECT count(*) FROM held WHERE method = 'ean')::integer AS "byEanBefore",
      (SELECT count(*) FROM fresh)::integer AS added, (SELECT count(*) FROM removed)::integer AS removed`;
  if (!row) throw new Error("the matching returned no counts");
  const { byCode, byEan, byCodeBefore, byEanBefore, ...counts } = row;
  return { ...counts, pairs: { byCode, byEan }, before: { byCode: byCodeBefore, byEan: byEanBefore } };
}

const hasCollapsed = (before: number, now: number): boolean => before >= COLLAPSE_FROM_PAIRS && now < before / 2;

// null, or why the run's pairs are worth a look. The codes are watched apart: the EANs may pair most of what they lose.
// The EANs alone are not: they give way to a code as soon as one is known
export function matchWarning({ pairs, before }: Pick<MatchCounts, "pairs" | "before">): string | null {
  if (hasCollapsed(before.byCode, pairs.byCode)) {
    return `pairs by code fell from ${before.byCode} to ${pairs.byCode}: the suppliers' codes or the competitor's pages changed`;
  }
  const all = pairs.byCode + pairs.byEan;
  const allBefore = before.byCode + before.byEan;
  return hasCollapsed(allBefore, all)
    ? `pairs by code and EAN fell from ${allBefore} to ${all}: the suppliers' EANs or the competitor's pages changed` : null;
}
