import { useMemo, useRef, useState } from "react";
import type { PhotoChoiceState } from "@/hooks/use-photo-choice";
import { type ChosenPhoto, encodeChosenPhoto } from "@/lib/photo-choice";
import { blobToDataUrl } from "@/lib/photo-frame";
import type { SearchResponse } from "@web/api";
import type { FilterState } from "@web/format";
import { changedKeys, type SettingsAnswer } from "@web/search-settings";
import { settingsErrorText } from "@web/settings-text";
import { errorTextFor } from "@web/text";
import type { SearchSettingsChoice } from "@web/useSearchSettings";
import type { SettingsSource } from "@web/useSettingsAnswer";
import { search } from "@/app/api";
import { useOwnProducts } from "@/app/own-products";
import { createSingleFlight, searchBody, searchFailure, type SearchState } from "@/app/search-form";
import type { Loaded } from "@/app/use-load";

export type PhotoSearchState = SearchState<ChosenPhoto>;

// A chosen photo in its frame, as the API takes it: a data URL of a JPEG, its longest side at most 1024 px
const encodePhoto = async (photo: ChosenPhoto) => blobToDataUrl(await encodeChosenPhoto(photo));

// The defaults read on this page in the shape the old screen's hook takes (@web/useSearchSettings): one rule of what a
// search sends of its settings on both screens. A read again that fails keeps the defaults read before, as the old hook
// does (web/src/useSettingsAnswer.ts): the manager's changes are kept against them, and a search still sends them. The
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
  formError: string | null;
  clearFormError: () => void;
  run: (filters: FilterState) => Promise<void>;
}

// One search at a time (createSingleFlight): a second Enter or click before the answer sends nothing. Photos still being
// read go with it (settled), and the previous results stay on screen, dimmed, until the new ones come.
export function useSearchRun({ query, photos, settings, onSettingsStale }: SearchRunInput): SearchRun {
  const own = useOwnProducts();
  const [state, setState] = useState<PhotoSearchState>({ kind: "idle" });
  const [isRunning, setIsRunning] = useState(false);
  // What the form lacks, for the photos it was said of: another photo, or another crop, takes it away
  const [formError, setFormError] = useState<{ message: string; photos: readonly ChosenPhoto[] } | null>(null);
  const [once] = useState(createSingleFlight);
  const searchCount = useRef(0);

  const send = async (filters: FilterState, chosen: readonly ChosenPhoto[]) => {
    const body = await searchBody({ query, photos: chosen, filters, overrides: settings.overrides }, encodePhoto);
    if (typeof body === "string") {
      setFormError({ message: body, photos: chosen });
      return;
    }
    setFormError(null);
    setState((current) => ({ kind: "pending", previous: current.kind === "done" ? current.shown : null }));
    let response: SearchResponse;
    try {
      response = await search(body);
    } catch (error) {
      setState({ kind: "error", error: searchFailure(error, settings.value, chosen.length > 0) });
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

  const run = async (filters: FilterState) => {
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
    state, isBusy: isRunning || state.kind === "pending", formError: shownError, clearFormError: () => setFormError(null), run,
  };
}
