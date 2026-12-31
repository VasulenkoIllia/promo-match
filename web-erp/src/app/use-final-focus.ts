import { type RefObject, useLayoutEffect, useRef } from "react";

// Where the focus goes when a side panel closes, for its finalFocus: to what opened it, or to fallback once a change made
// in the panel has taken that off the page
export function useFinalFocus(isOpen: boolean, fallback: RefObject<HTMLElement | null> | undefined): () => HTMLElement | true {
  const opener = useRef<Element | null>(null);
  // Taken before the panel moves the focus in (it does so in a microtask)
  useLayoutEffect(() => {
    if (isOpen) opener.current = document.activeElement;
  }, [isOpen]);
  return () => {
    const from = opener.current;
    if (from?.isConnected === false) return fallback?.current ?? true;
    // By name, not left to the panel: what it remembers is its own field, when that takes the focus as it is drawn
    return from instanceof HTMLElement && from !== document.body ? from : true;
  };
}
