import { useCallback, useState } from "react";
import type { MatchedModel, ModelMatches } from "@/core/catalog-api";
import { pairErrorText } from "@/core/catalog-text";
import { type ErrorText, errorTextFor } from "@/core/text";
import { decideMatch, fetchModelMatches } from "@/app/api";
import { type LoadState, useLoad } from "@/app/use-load";

// The other product of a pair, a match or one found to be paired
export type OtherModel = Pick<MatchedModel, "modelId" | "source" | "code" | "name">;

export interface Pairs {
  state: LoadState<ModelMatches>;
  reload: () => void;
  // One word at a time: the answers of two at once would put each other's lists back
  isPending: boolean;
  // place: of the button pressed, which alone shows it. The same product may stand in two lists, and a new search has new
  // places, so an old failure is not said again
  failure: { place: string; error: ErrorText } | null;
  // A person's word on the pair; false: it was not taken, and failure says why
  decide: (other: OtherModel, isSame: boolean, place: string) => Promise<boolean>;
}

// The matches of a product with the words people say on them. onPaired: after each word, for what else shows the pairs
export function usePairs(modelId: number, onPaired?: () => void): Pairs {
  const load = useCallback((signal: AbortSignal) => fetchModelMatches(modelId, signal), [modelId]);
  const { state, reload, replace } = useLoad(load);
  const [isPending, setIsPending] = useState(false);
  const [failure, setFailure] = useState<Pairs["failure"]>(null);

  const decide = async (other: OtherModel, isSame: boolean, place: string) => {
    if (isPending) return false;
    setIsPending(true);
    setFailure(null);
    try {
      replace(await decideMatch(modelId, other.modelId, isSame));
      onPaired?.();
      return true;
    } catch (caught) {
      setFailure({ place, error: errorTextFor(caught, pairErrorText) });
      return false;
    } finally {
      setIsPending(false);
    }
  };
  return { state, reload, isPending, failure, decide };
}
