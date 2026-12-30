import { useCallback, useEffect, useRef, useState } from "react";

export type LoadState<T> =
  | { kind: "loading" }
  // readAt: when the answer came, ms
  | { kind: "ok"; value: T; readAt: number }
  | { kind: "error"; error: unknown };

export interface Loaded<T> {
  state: LoadState<T>;
  // Shows the loading again and reads anew: «Спробувати ще», «Оновити»
  reload: () => void;
  // Reads anew and keeps what is on screen meanwhile, after a change the screen made itself; settles with the read. A
  // failed read puts the error on screen with its retry: the list must not stay as it was before the change unsaid
  refresh: () => Promise<void>;
  // Reads anew in case something changed elsewhere: a failed read leaves the screen as it was, with all that is open on
  // it, and settles with false
  recheck: () => Promise<boolean>;
  // The answer of a save, put on screen at once
  replace: (value: T) => void;
}

// One read of a page's data, aborted when the page goes or a newer read starts, so a late answer never overwrites a newer
// one. `load` is a function of the module (src/app/api.ts): a new one each render would read without end.
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<LoadState<T>>({ kind: "loading" });
  const reading = useRef<AbortController | null>(null);
  // Gone with its page: a change that settles later (a save, a sign-out) starts no read of its own then
  const isGone = useRef(false);

  // false: it failed; a read given up for a newer one or with the page did not
  const read = useCallback(async (isErrorShown: boolean) => {
    if (isGone.current) return true;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const value = await load(controller.signal);
      if (!controller.signal.aborted) setState({ kind: "ok", value, readAt: Date.now() });
      return true;
    } catch (error) {
      if (controller.signal.aborted) return true;
      if (isErrorShown) setState(() => ({ kind: "error", error }));
      return false;
    }
  }, [load]);
  const refresh = useCallback(async () => {
    await read(true);
  }, [read]);
  const recheck = useCallback(() => read(false), [read]);

  useEffect(() => {
    isGone.current = false;
    void refresh();
    return () => {
      isGone.current = true;
      reading.current?.abort();
    };
  }, [refresh]);

  const reload = useCallback(() => {
    setState({ kind: "loading" });
    void refresh();
  }, [refresh]);
  // A read started before the save would bring back what was there before it
  const replace = useCallback((value: T) => {
    reading.current?.abort();
    setState({ kind: "ok", value, readAt: Date.now() });
  }, []);

  return { state, reload, refresh, recheck, replace };
}
