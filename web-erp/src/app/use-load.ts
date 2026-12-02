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

  const refresh = useCallback(async () => {
    if (isGone.current) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const value = await load(controller.signal);
      if (!controller.signal.aborted) setState({ kind: "ok", value, readAt: Date.now() });
    } catch (error) {
      if (!controller.signal.aborted) setState(() => ({ kind: "error", error }));
    }
  }, [load]);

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

  return { state, reload, refresh, replace };
}
