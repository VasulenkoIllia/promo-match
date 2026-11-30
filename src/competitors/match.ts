// The matching by code after a competitor's import (docs/integrations.md, «Конкуренти», decisions 2026-11-30): an
// active product of the competitor whose page names one of our suppliers (attributes.supplierRef, written by its
// adapter) is paired with that supplier's active model of the code, or with the model of the SKU when the code is a
// variant's (Inspirion's "56-1102166"). No vectors and no paid call. One statement brings the competitor's pairs of
// method code to what its pages name now: a pair no page names is removed, a new one added, the rest keep their
// created_at, the day they were first found. A code is the surest evidence, so a pair another method found becomes code.
import type { PrismaClient } from "../generated/prisma/client.js";

// A run that keeps under half of at least this many pairs is a warning: the suppliers' codes or the competitor's pages
// changed under the matching
const COLLAPSE_FROM_PAIRS = 100;

export interface MatchCounts {
  // Active products that name a supplier of ours
  named: number;
  // Pairs after the run: a page names one code, so one pair a product
  matched: number;
  added: number;
  removed: number;
}

export async function matchByCode(db: PrismaClient, sourceId: number): Promise<MatchCounts> {
  // Exact codes, so the unique (source_id, code) of product_model and (source_id, sku) of variant serve the joins:
  // a few thousand products a run (2026-11-30)
  const [row] = await db.$queryRaw<{ named: number; matched: number; added: number; removed: number }[]>`
    WITH named AS (
      SELECT c.id, c.attributes->'supplierRef'->>'source' AS source, c.attributes->'supplierRef'->>'code' AS code
      FROM product_model c
      WHERE c.source_id = ${sourceId} AND c.is_active AND c.attributes ? 'supplierRef'
    ), wanted AS (
      SELECT DISTINCT n.id AS competitor_model_id, t.id AS model_id
      FROM named n
      JOIN source ss ON ss.code = n.source AND ss.kind = 'supplier'
      LEFT JOIN product_model m ON m.source_id = ss.id AND m.code = n.code
      LEFT JOIN variant v ON m.id IS NULL AND v.source_id = ss.id AND v.sku = n.code
      -- An inactive model is no pair: Axpol's codes of its Polish site, off since 2026-11-19, matched 607 pages
      JOIN product_model t ON t.id = coalesce(m.id, v.model_id) AND t.is_active
    ), removed AS (
      DELETE FROM competitor_match cm USING product_model c
      WHERE cm.competitor_model_id = c.id AND c.source_id = ${sourceId} AND cm.method = 'code'
        AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.competitor_model_id = cm.competitor_model_id AND w.model_id = cm.model_id)
      RETURNING 1
    ), added AS (
      INSERT INTO competitor_match (competitor_model_id, model_id, method)
      SELECT competitor_model_id, model_id, 'code' FROM wanted
      ON CONFLICT (competitor_model_id, model_id) DO UPDATE SET method = 'code' WHERE competitor_match.method <> 'code'
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM named)::integer AS named, (SELECT count(*) FROM wanted)::integer AS matched,
      (SELECT count(*) FROM added)::integer AS added, (SELECT count(*) FROM removed)::integer AS removed`;
  return row ?? { named: 0, matched: 0, added: 0, removed: 0 };
}

// null, or why the run's pairs are worth a look
export function matchWarning({ matched, added, removed }: MatchCounts): string | null {
  const before = matched - added + removed;
  return before >= COLLAPSE_FROM_PAIRS && matched < before / 2
    ? `pairs by code fell from ${before} to ${matched}: the suppliers' codes or the competitor's pages changed` : null;
}
