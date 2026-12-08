import { useMemo, useRef, useState } from "react";
import type { PhotoChoiceState } from "@/hooks/use-photo-choice";
import { type ChosenPhoto, encodeChosenPhoto } from "@/lib/photo-choice";
import { blobToDataUrl } from "@/lib/photo-frame";
import type { SearchResponse } from "@/core/api";
import type { FilterState } from "@/core/format";
import { changedKeys, type SettingsAnswer } from "@/core/search-settings";
import { settingsErrorText } from "@/core/settings-text";
import { errorTextFor } from "@/core/text";
import type { SearchSettingsChoice } from "@/core/useSearchSettings";
import type { SettingsSource } from "@/core/useSettingsAnswer";
import type { Message } from "@/core/words";
import { search } from "@/app/api";
import { useOwnProducts } from "@/app/own-products";
import { createSingleFlight, formIssue, searchBody, searchFailure, type SearchState, shownOf } from "@/app/search-form";
import type { Loaded } from "@/app/use-load";

export type PhotoSearchState = SearchState<ChosenPhoto>;

// A chosen photo in its frame, as the API takes it: a data URL of a JPEG, its longest side at most 1024 px
const encodePhoto = async (photo: ChosenPhoto) => blobToDataUrl(await encodeChosenPhoto(photo));

// The defaults read on this page in the shape core/useSearchSettings.ts takes: one rule of what a search sends of its
// settings. A read again that fails keeps the defaults read before: the manager's changes are kept against them, and a
// search still sends them. The
// error shows only when none were read yet, or after «Спробувати ще», which shows the loading first.
export function useSettingsSource(loaded: Loaded<SettingsAnswer>): SettingsSource {
  const { state, reload, refresh, replace } = loaded;
  const [kept, setKept] = useState<SettingsAnswer | null>(null);
  const latest = state.kind === "ok" ? state.value : state.kind === "loading" ? null : kept;
  if (latest !== kept) setKept(latest);
  return useMemo(() => ({
    state: latest ? { kind: "ok", answer: latest }
      : state.kind === "error" ? { kind: "error", error: errorTextFor(state.error, settingsErrorText) } : { kind: "loading" },
    retry: reload,
    refresh: () => void refresh(),
    replace,
  }), [latest, state, reload, refresh, replace]);
}

interface SearchRunInput {
  query: string;
  photos: PhotoChoiceState;
  settings: SearchSettingsChoice;
  // The defaults the search ran with differ from those on screen: they changed on the server since
  onSettingsStale: () => void;
}

export interface SearchRun {
  state: PhotoSearchState;
  // From the press on: while its photos are encoded too, before the search is sent
  isBusy: boolean;
  formError: Message | null;
  clearFormError: () => void;
  run: (filters: FilterState) => Promise<void>;
  // No search on screen: «Очистити», offered only while none is busy, since one on its way would show its results after
  clear: () => void;
}

// One search at a time (createSingleFlight): a second Enter or click before the answer sends nothing. Photos still being
// read go with it (settled), and the previous results stay on screen until the new ones come, or under the error.
export function useSearchRun({ query, photos, settings, onSettingsStale }: SearchRunInput): SearchRun {
  const own = useOwnProducts();
  const [state, setState] = useState<PhotoSearchState>({ kind: "idle" });
  const [isRunning, setIsRunning] = useState(false);
  // What the form lacks, for the photos it was said of: another photo, or another crop, takes it away
  const [formError, setFormError] = useState<{ message: Message; photos: readonly ChosenPhoto[] } | null>(null);
  const [once] = useState(createSingleFlight);
  const searchCount = useRef(0);

  const send = async (filters: FilterState, chosen: readonly ChosenPhoto[]) => {
    const body = await searchBody({ query, photos: chosen, filters, overrides: settings.overrides }, encodePhoto);
    if (typeof body === "function") {
      setFormError({ message: body, photos: chosen });
      return;
    }
    setFormError(null);
    setState((current) => ({ kind: "pending", previous: shownOf(current) }));
    let response: SearchResponse;
    try {
      response = await search(body);
    } catch (error) {
      const failure = searchFailure(error, settings.value, chosen.length > 0);
      setState((current) => ({ kind: "error", error: failure, previous: shownOf(current) }));
      return;
    }
    // Paid by now: nothing after this may turn the results into an error, which would ask for the search again
    searchCount.current += 1;
    setState({ kind: "done", shown: {
      id: searchCount.current, response, query: query.trim(), photos: chosen, categories: filters.sharedCategories,
      facts: filters.facts, filters: body.filters,
    } });
    own.showModels(response.results.map((result) => result.modelId));
    if (response.settings && settings.value && changedKeys(response.settings, settings.value).length) onSettingsStale();
  };

  const isBusy = isRunning || state.kind === "pending";
  const run = async (filters: FilterState) => {
    // With no photo still being read, what the form lacks is known at the press: said at once, with no busy spinner over
    // the results for a search that sends nothing. A press while one runs is dropped below, as before.
    if (!isBusy && !photos.loading) {
      const issue = formIssue({ query, photos: photos.value.photos, filters });
      if (issue) {
        setFormError({ message: issue, photos: photos.value.photos });
        return;
      }
    }
    await once(async () => {
      setIsRunning(true);
      try {
        const { photos: chosen } = await photos.settled();
        await send(filters, chosen);
      } finally {
        setIsRunning(false);
      }
    });
  };

  const shownError = formError && formError.photos === photos.value.photos ? formError.message : null;
  return {
    state, isBusy, formError: shownError, clearFormError: () => setFormError(null), run,
    clear: () => {
      setState({ kind: "idle" });
      setFormError(null);
      // No cards, no marks to read again after a link elsewhere, and no failed read left to warn about
      own.showModels([]);
    },
  };
}
