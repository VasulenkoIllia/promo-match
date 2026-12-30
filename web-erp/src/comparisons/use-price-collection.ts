import { useCallback, useEffect, useRef, useState } from "react";
import { endedPages } from "@/core/collection-text";
import type { CollectionRun } from "@/core/comparisons-api";
import { fetchCollection, startCollection, stopCollection } from "@/app/api";
import { type LoadState, useLoad } from "@/app/use-load";

// The server takes a run further every 30 s, and a page of a quick site ends in between
const POLL_MS = 5_000;
// Of the table, after the last pages of a run that is over: one the server cannot answer for is not asked for all day
const MAX_TABLE_RETRIES = 5;

// Pages of it may still be ordered
const isOrdering = (run: CollectionRun) => run.stoppedAt === null && run.finishedAt === null;

export interface PriceCollection {
  // The last run; null: the comparison had none
  state: LoadState<CollectionRun | null>;
  reload: () => void;
  // The last read of the progress failed; it is read again
  isPollFailing: boolean;
  busy: "starting" | "stopping" | null;
  // Of the last start or stop the server did not take; null: none
  error: unknown;
  // Settle with whether the server took it
  start: () => Promise<boolean>;
  stop: () => Promise<boolean>;
}

// The collection of a comparison's prices, read again while one goes on: it does not need the page, the page follows it.
// onEnded: some of its pages came to their end, so the table has more to show; settles with whether it was read
export function usePriceCollection(comparisonId: number, onEnded: () => Promise<boolean>): PriceCollection {
  const load = useCallback((signal: AbortSignal) => fetchCollection(comparisonId, signal), [comparisonId]);
  const { state, reload, replace } = useLoad(load);
  const [failedPolls, setFailedPolls] = useState(0);
  const [busy, setBusy] = useState<PriceCollection["busy"]>(null);
  const [error, setError] = useState<unknown>(null);
  // Reads of the table that failed in a row since the last pages came: the run is read on, though it is over, and the
  // table with it
  const [failedTables, setFailedTables] = useState(0);
  const run = state.kind === "ok" ? state.value : null;
  const isFollowed = run !== null && (run.finishedAt === null || (failedTables > 0 && failedTables <= MAX_TABLE_RETRIES));
  const readAt = state.kind === "ok" ? state.readAt : 0;

  useEffect(() => {
    if (!isFollowed || busy) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchCollection(comparisonId, controller.signal).then((value) => {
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
  }, [isFollowed, busy, readAt, failedPolls, comparisonId, replace]);

  // What the first read finds is in the table already. Another run than before: the rest of that one may have come unseen
  const seen = useRef<{ id: number; ended: number } | null>(null);
  useEffect(() => {
    if (!run) return;
    const before = seen.current;
    const ended = endedPages(run);
    seen.current = { id: run.id, ended };
    if (!before || (before.id === run.id && ended <= before.ended)) return;
    void onEnded().then((isRead) => {
      setFailedTables((count) => (isRead ? 0 : count + 1));
      if (!isRead && seen.current?.id === run.id) seen.current = before;
    });
  }, [run, onEnded]);

  const act = useCallback(async (kind: "starting" | "stopping", call: (id: number) => Promise<CollectionRun | null>) => {
    setBusy(kind);
    setError(null);
    try {
      replace(await call(comparisonId));
      setFailedPolls(0);
      return true;
    } catch (caught) {
      // The server may have done it all the same, with only its answer lost
      const found = await fetchCollection(comparisonId, new AbortController().signal).catch(() => null);
      if (found) replace(found);
      if (found && isOrdering(found) === (kind === "starting")) return true;
      setError(caught);
      return false;
    } finally {
      setBusy(null);
    }
  }, [comparisonId, replace]);
  const start = useCallback(() => act("starting", startCollection), [act]);
  const stop = useCallback(() => act("stopping", stopCollection), [act]);

  return { state, reload, isPollFailing: failedPolls > 0, busy, error, start, stop };
}
