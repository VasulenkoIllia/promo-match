import { type RefObject, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/erp/page-header";
import { useFocusHeadingOnNavigation } from "@/hooks/use-focus-heading";
import { usePhotoChoice } from "@/hooks/use-photo-choice";
import { announce } from "@/lib/announce";
import type { FactFilters } from "@/core/api";
import { type FilterState, sharedCategoryIndex } from "@/core/format";
import { text } from "@/core/text";
import { useSearchSettings } from "@/core/useSearchSettings";
import { fetchSearchOptions, fetchSearchSettings } from "@/app/api";
import { EMPTY_FILTERS, initialModel, MAX_PHOTOS } from "@/app/search-form";
import { useLoad } from "@/app/use-load";
import { QueryPanel } from "@/search/QueryPanel";
import { SearchResults } from "@/search/SearchResults";
import { type PhotoSearchState, useSearchRun, useSettingsSource } from "@/search/use-search";

// Back on the search from another page (the shell keeps it mounted): the focus goes to its heading, as the kit's hook does
// on a move (WCAG 2.4.3), but without scrolling to it, so the page stays where the results were left (Shell.tsx). The
// defaults are read again: an admin may have saved new ones meanwhile, and «Додатково» must show what a search runs with.
// So they are when the browser tab comes back into view.
function useReturn(isActive: boolean, heading: RefObject<HTMLHeadingElement | null>, refresh: () => Promise<void>) {
  const wasActive = useRef(isActive);
  const onReturn = useEffectEvent(() => {
    heading.current?.focus({ preventScroll: true });
    void refresh();
  });
  useEffect(() => {
    if (isActive && !wasActive.current) onReturn();
    wasActive.current = isActive;
    if (!isActive) return;
    const onShown = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onShown);
    return () => document.removeEventListener("visibilitychange", onShown);
  }, [isActive, refresh]);
}

// The results' status line is hidden with this page: a search that ends while another page is open is said there
function useAnnounceHidden(state: PhotoSearchState, isActive: boolean) {
  const onSettled = useEffectEvent((settled: PhotoSearchState) => {
    if (isActive) return;
    if (settled.kind === "done") announce(text.search.doneElsewhere);
    else if (settled.kind === "error") announce(text.search.failedElsewhere(settled.error.message));
  });
  useEffect(() => onSettled(state), [state]);
}

// The search: photos, text, filters and settings on the left, the cards of the models found on the right. The shell keeps
// this page mounted while another one is open (src/app/Shell.tsx): the form and the paid results outlive a move in the
// menu, as on the old screen's tabs. isActive: it is the page on screen.
export function SearchPage({ isActive }: { isActive: boolean }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // The first opening is a move like any other; the returns are useReturn's
  useFocusHeadingOnNavigation(heading, "search");
  const resultsHeadingId = useId();

  const options = useLoad(fetchSearchOptions);
  const settingsLoad = useLoad(fetchSearchSettings);
  useReturn(isActive, heading, settingsLoad.refresh);
  const settings = useSearchSettings(useSettingsSource(settingsLoad));
  const photos = usePhotoChoice({ max: MAX_PHOTOS });
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<FilterState>(EMPTY_FILTERS);
  const search = useSearchRun({ query, photos, settings, onSettingsStale: () => void settingsLoad.refresh() });
  useAnnounceHidden(search.state, isActive);

  const loaded = options.state.kind === "ok" ? options.state.value : null;
  const categories = useMemo(() => sharedCategoryIndex(loaded?.sharedCategories ?? []), [loaded]);
  // The screen picks no model (owner's decision 2026-12-01): the default one with a key, or the first with a key
  const filters = { ...form, model: loaded ? initialModel(loaded) : "" };

  const searchWith = (next: FilterState) => {
    setForm(next);
    void search.run(next);
  };
  // The manager may have added the suggested one by hand meanwhile
  const applyCategory = (code: string) => searchWith({
    ...filters, sharedCategories: filters.sharedCategories.includes(code) ? filters.sharedCategories : [...filters.sharedCategories, code],
  });

  return (
    <div className="space-y-6">
      <PageHeader title={t("search.title")} headingRef={heading} />
      <div className="grid gap-6 @4xl:grid-cols-3">
        <QueryPanel
          photos={photos}
          maxPhotos={MAX_PHOTOS}
          query={query}
          onQuery={(next) => {
            setQuery(next);
            search.clearFormError();
          }}
          options={options.state}
          onRetryOptions={options.reload}
          filters={filters}
          onFilters={(next) => {
            setForm(next);
            search.clearFormError();
          }}
          categories={categories}
          settings={settings}
          isPending={search.isBusy}
          formError={search.formError}
          onSearch={() => {
            // Enter in the text submits the form before the options come: as the button, it sends nothing then
            if (loaded) void search.run(filters);
          }}
        />
        <section className="min-w-0 @4xl:col-span-2" aria-labelledby={resultsHeadingId} aria-busy={search.state.kind === "pending"}>
          <h2 id={resultsHeadingId} className="sr-only">{text.results.heading}</h2>
          <SearchResults
            state={search.state}
            categories={categories}
            query={query}
            photos={photos.value.photos}
            isBusy={search.isBusy}
            onApplyCategory={applyCategory}
            onApplyFact={(facts: FactFilters) => searchWith({ ...filters, facts: { ...filters.facts, ...facts } })}
          />
        </section>
      </div>
    </div>
  );
}
