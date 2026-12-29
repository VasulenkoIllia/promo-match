// The last prices collected of many products at once, for the price comparisons (src/price-comparisons/table.ts): of
// each the snapshot its card shows, of the last order that brought prices (src/competitors/price-orders.ts, read).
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

// One grid at a time, as some are of megabytes and a comparison may have over a hundred: the reader takes its prices out
// of each and lets it go. A product never collected is left out
export async function* lastGrids(db: PrismaClient, modelIds: number[], log: Pick<PriceLog, "error">): AsyncGenerator<LastGrid | UnreadableGrid> {
  if (!modelIds.length) return;
  const last = await db.$queryRaw<{ snapshotId: number }[]>`
    SELECT DISTINCT ON (model_id) snapshot_id AS "snapshotId" FROM competitor_price_order
    WHERE model_id = ANY(${modelIds}::integer[]) AND snapshot_id IS NOT NULL ORDER BY model_id, created_at DESC`;
  for (const { snapshotId: id } of last) {
    const { modelId, collectedAt, isComplete, grid } = await db.competitorPriceSnapshot.findUniqueOrThrow({ where: { id } });
    let read: PriceGrid | null = null;
    try {
      read = priceGrid(grid);
    } catch (error) {
      if (!(error instanceof ScraperError)) throw error;
      log.error({ modelId, snapshotId: id, reason: error.message }, "competitor prices: a kept grid cannot be read");
    }
    yield read ? { modelId, grid: read, collectedAt: collectedAt.toISOString(), isComplete } : { modelId, grid: null };
  }
}
