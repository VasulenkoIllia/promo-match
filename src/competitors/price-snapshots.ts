// The prices collected of many products at once, for the price comparisons (src/price-comparisons/table.ts): of each the
// snapshot its card shows, of the last order that brought prices (src/competitors/price-orders.ts, read), and the
// earlier ones that may hold a quantity the last was not asked for.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type PriceGrid, priceGrid } from "./price-grid.js";
import type { PriceLog } from "./price-orders.js";
import { ScraperError } from "./scraper-api.js";

export interface LastGrid {
  modelId: number;
  grid: PriceGrid;
  // ISO
  collectedAt: string;
  isComplete: boolean;
}

// Kept by an earlier release, whose check was looser: one such grid must not take a whole comparison down
export interface UnreadableGrid {
  modelId: number;
  grid: null;
}

// The snapshots worth reading of each product, the newest first, by product: the last one, the last asked for each of the
// quantities and the last of the site's whole scale. Out of the orders, as a grid itself may be of megabytes. A product
// never collected is left out
export async function snapshotsOf(db: Pick<PrismaClient, "$queryRaw">, modelIds: number[], quantities: number[]): Promise<Map<number, number[]>> {
  if (!modelIds.length) return new Map();
  const rows = await db.$queryRaw<{ modelId: number; snapshotId: number }[]>`
    WITH priced AS (
      SELECT id, model_id, snapshot_id, created_at, quantities, is_site_quantities, cardinality(print_options) = 0 AS is_every_print
      FROM competitor_price_order WHERE model_id = ANY(${modelIds}::integer[]) AND snapshot_id IS NOT NULL
    ), picked AS (
      (SELECT DISTINCT ON (model_id) id FROM priced ORDER BY model_id, created_at DESC, id DESC)
      UNION
      (SELECT DISTINCT ON (p.model_id, q.quantity) p.id FROM priced p JOIN unnest(${quantities}::integer[]) AS q (quantity)
        ON q.quantity = ANY(p.quantities) WHERE p.is_every_print ORDER BY p.model_id, q.quantity, p.created_at DESC, p.id DESC)
      UNION
      (SELECT DISTINCT ON (model_id) id FROM priced WHERE is_every_print AND is_site_quantities ORDER BY model_id, created_at DESC, id DESC)
    )
    SELECT p.model_id AS "modelId", p.snapshot_id AS "snapshotId" FROM priced p JOIN picked USING (id)
    ORDER BY p.model_id, p.created_at DESC, p.id DESC`;
  return new Map([...Map.groupBy(rows, (row) => row.modelId)].map(([modelId, own]) => [modelId, [...new Set(own.map((row) => row.snapshotId))]]));
}

export async function readGrid(db: Pick<PrismaClient, "competitorPriceSnapshot">, id: number, log: Pick<PriceLog, "error">):
  Promise<LastGrid | UnreadableGrid> {
  const { modelId, collectedAt, isComplete, grid } = await db.competitorPriceSnapshot.findUniqueOrThrow({ where: { id } });
  try {
    return { modelId, grid: priceGrid(grid), collectedAt: collectedAt.toISOString(), isComplete };
  } catch (error) {
    if (!(error instanceof ScraperError)) throw error;
    log.error({ modelId, snapshotId: id, reason: error.message }, "competitor prices: a kept grid cannot be read");
    return { modelId, grid: null };
  }
}
