// Takes the open orders of prices further while nobody has their page open (src/competitors/price-orders.ts), so the
// prices reach this database without a visit. In the app's own process, as the search journal's pruning: a run with no
// open order is one indexed read. Two copies of the app during a deploy do no harm, every step may run twice.
import type { PriceLog } from "./price-orders.js";

// From the start of one run to the start of the next. A page of a quick site takes seconds, and until its end is read
// here the site has one order less; how often the service itself is asked is the client's (CALL_GAP_MS)
export const GOING_EVERY_MS = 5_000;
// With nothing open, and after a run that failed: a database that is away is one line in the log in this time
export const REST_EVERY_MS = 30_000;

export interface PriceTimer {
  // Does not wait for the next run: an order was just asked for. One still going is not doubled, another follows it
  runNow(): void;
  // Ends the timer and waits for a run still going, so the database is not closed under it
  stop(): Promise<void>;
}

// step: settles with whether anything is still open
export function startPriceTimer(step: (signal: AbortSignal) => Promise<boolean>, log: Pick<PriceLog, "error">,
  { goingMs, restMs } = { goingMs: GOING_EVERY_MS, restMs: REST_EVERY_MS }): PriceTimer {
  const stopping = new AbortController();
  let next: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  // Asked for while a run was going, which may have passed the new order by
  let isWoken = false;

  const run = async (): Promise<boolean> => {
    isWoken = false;
    try {
      return await step(stopping.signal);
    } catch (error) {
      if (!stopping.signal.aborted) log.error({ err: error }, "competitor prices: the open orders were not read");
      return false;
    }
  };
  const start = () => {
    const startedAtMs = performance.now();
    running = run().then((isGoing) => {
      running = undefined;
      const everyMs = isGoing ? goingMs : restMs;
      wait(isWoken ? 0 : Math.max(0, startedAtMs + everyMs - performance.now()));
    });
  };
  function wait(ms: number) {
    if (stopping.signal.aborted) return;
    clearTimeout(next);
    next = setTimeout(start, ms);
    next.unref();
  }

  // What the app was closed in the middle of goes on soon after its start
  wait(goingMs);
  return {
    runNow() {
      if (running) isWoken = true;
      else wait(0);
    },
    async stop() {
      stopping.abort();
      clearTimeout(next);
      await running;
    },
  };
}
