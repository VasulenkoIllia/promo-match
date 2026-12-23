// Takes the open orders of prices further while nobody has their page open (src/competitors/price-orders.ts), so the
// prices reach this database without a visit. In the app's own process, as the search journal's pruning: a run with no
// open order is one indexed read. Two copies of the app during a deploy do no harm, every step may run twice.
import type { PriceLog, PriceOrdersService } from "./price-orders.js";

// The service renews an order's progress every 30 s
export const ADVANCE_EVERY_MS = 30_000;

export interface PriceTimer {
  // Ends the timer and waits for a run still going, so the database is not closed under it
  stop(): Promise<void>;
}

// A run still going when the next is due is not doubled
export function startPriceTimer(orders: Pick<PriceOrdersService, "advanceAll">, log: Pick<PriceLog, "error">,
  everyMs = ADVANCE_EVERY_MS): PriceTimer {
  const stopping = new AbortController();
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    running ??= orders.advanceAll(stopping.signal).catch((error: unknown) => {
      if (!stopping.signal.aborted) log.error({ err: error }, "competitor prices: the open orders were not read");
    }).finally(() => {
      running = undefined;
    });
  }, everyMs);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      stopping.abort();
      await running;
    },
  };
}
