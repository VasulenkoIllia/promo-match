import { useCallback, useEffect, useState } from "react";
import { isAnswerLost, type PriceRequest, type ProductPrices } from "@/core/prices-api";
import { fetchProductPrices, orderPrices } from "@/app/api";
import { type LoadState, useLoad } from "@/app/use-load";

// The collection service renews an order's progress every 30 s at most, so more often would show the same
const POLL_MS = 5_000;

interface ProductPricesState {
  state: LoadState<ProductPrices | null>;
  reload: () => void;
  // The last read of the progress failed; it is read again, the prices on screen stay
  isPollFailing: boolean;
  isOrdering: boolean;
  // Of the last order the server did not take; null: none
  orderError: unknown;
  // Settles with whether the server took it
  order: (request: PriceRequest) => Promise<boolean>;
}

// A product's collected prices, read again while a collection goes on: the collection does not need the page, the page
// follows it
export function useProductPrices(modelId: number): ProductPricesState {
  const load = useCallback((signal: AbortSignal) => fetchProductPrices(modelId, signal), [modelId]);
  const { state, reload, replace } = useLoad(load);
  const [failedPolls, setFailedPolls] = useState(0);
  const [isOrdering, setIsOrdering] = useState(false);
  const [orderError, setOrderError] = useState<unknown>(null);
  const shown = state.kind === "ok" ? state.value : null;
  const isGoing = shown?.order != null;
  const readAt = state.kind === "ok" ? state.readAt : 0;

  useEffect(() => {
    if (!isGoing || isOrdering) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchProductPrices(modelId, controller.signal, shown).then((value) => {
        if (controller.signal.aborted) return;
        setFailedPolls(0);
        replace(value);
      }, () => {
        if (!controller.signal.aborted) setFailedPolls((count) => count + 1);
      });
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // readAt and failedPolls: every answer, good or not, sets the next read
  }, [isGoing, isOrdering, readAt, failedPolls, modelId, shown, replace]);

  const order = useCallback(async (request: PriceRequest) => {
    setIsOrdering(true);
    setOrderError(null);
    try {
      replace(await orderPrices(modelId, request));
      setFailedPolls(0);
      return true;
    } catch (error) {
      // A collection cannot be called back: one that goes on after all is shown rather than a mistake
      const value = isAnswerLost(error) ? await load(new AbortController().signal).catch(() => null) : null;
      if (value?.order) {
        replace(value);
        return true;
      }
      setOrderError(error);
      return false;
    } finally {
      setIsOrdering(false);
    }
  }, [modelId, load, replace]);

  return { state, reload, isPollFailing: failedPolls > 0, isOrdering, orderError, order };
}
