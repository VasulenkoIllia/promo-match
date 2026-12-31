import { useCallback, useRef, useState } from "react";
import { holdUnsavedChanges } from "@/lib/page-reload";
import type { OrderCard } from "@/core/orders-api";
import { type OrderConflictWords, orderErrorOf } from "@/core/orders-text";
import type { ErrorText } from "@/core/text";

// Sends a change of the order and puts its answer on screen; throws the call's error
export type RunChange = (change: () => Promise<OrderCard>) => Promise<void>;

interface OrderChanges {
  run: RunChange;
  // Once nothing is being sent; false: some of what was on its way failed
  settled: () => Promise<boolean>;
}

// The changes of one order, one after another in the order made: a field is saved as the person leaves it, so the next may
// be typed and left before the first answers, and an answer overtaken by an older one would put that field's old sum back.
// A failed change lets the next go on, and onFailed reads the order anew: it may have changed elsewhere, or by this very
// change when only its answer was lost
export function useOrderChanges(onOrder: (order: OrderCard) => void, onFailed: () => void): OrderChanges {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const failures = useRef(0);
  const run = useCallback<RunChange>((change) => {
    const release = holdUnsavedChanges();
    const done = last.current.then(change).then(onOrder);
    last.current = done.then(release, () => {
      release();
      failures.current += 1;
      onFailed();
    });
    return done;
  }, [onOrder, onFailed]);
  const settled = useCallback(async () => {
    const failuresBefore = failures.current;
    let awaited: Promise<unknown>;
    do {
      awaited = last.current;
      await awaited;
    } while (awaited !== last.current);
    // The fields learn how their own saves ended after the queue does
    await new Promise((resolve) => { setTimeout(resolve); });
    return failures.current === failuresBefore;
  }, []);
  return { run, settled };
}

// A button's change: disabled while it goes, its failure beside it
export function useOrderAction(run: RunChange) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  // false: it failed, or another press is going on
  const act = async (change: () => Promise<OrderCard>, conflict?: OrderConflictWords): Promise<boolean> => {
    if (isPending) return false;
    setIsPending(true);
    setError(null);
    try {
      await run(change);
      return true;
    } catch (caught) {
      setError(orderErrorOf(caught, conflict));
      return false;
    } finally {
      setIsPending(false);
    }
  };
  // The failure was of something no longer on screen
  const clear = () => setError(null);
  return { isPending, error, act, clear };
}
