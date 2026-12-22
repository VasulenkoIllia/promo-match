import { type RefObject, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/erp/page-header";
import { useFocusHeadingOnNavigation } from "@/hooks/use-focus-heading";
import { usePhotoChoice } from "@/hooks/use-photo-choice";
import { announce } from "@/lib/announce";
import { useLanguage } from "@/lib/i18n";
import type { ConditionKey } from "@/core/api";
import { type FilterState, sharedCategoryIndex } from "@/core/format";
import { useSearchSettings } from "@/core/useSearchSettings";
import { useWords } from "@/core/words";
import { fetchSearchOptions, fetchSearchSettings } from "@/app/api";
import { EXACT_OFF, type ExactChoice, exactConditionsOf, isSwitchFelt, withTick } from "@/app/exact-conditions";
import { EMPTY_FILTERS, initialModel, isPageSearchKey, isStaleSearch, MAX_PHOTOS, shownOf } from "@/app/search-form";
import { useLoad } from "@/app/use-load";
import { QueryPanel } from "@/search/QueryPanel";
import { SearchResults } from "@/search/SearchResults";
import { ToTopButton } from "@/search/ToTopButton";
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
  const words = useWords();
  const onSettled = useEffectEvent((settled: PhotoSearchState) => {
    if (isActive) return;
    if (settled.kind === "done") announce(words.t("search.doneElsewhere"));
    else if (settled.kind === "error") announce(words.t("search.failedElsewhere", { message: settled.error.message(words) }));
  });
  useEffect(() => onSettled(state), [state]);
}

// Where Enter has a job of its own: a control, a field, a list or a menu
const OWNS_ENTER = [
  "a[href]", "button", "input", "select", "textarea", "summary", "[contenteditable]", "[role=button]", "[role=link]",
  "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=tab]", "[role=option]", "[role=combobox]", "[role=listbox]",
  "[role=menu]", "[role=menuitem]",
].join(", ");

// Enter away from the text searches as the button does (isPageSearchKey), the kit's useShortcut being for keys of the
// whole app: with the focus anywhere on the page off its controls. That is the shell's main after a click on the page,
// its heading after a move (a pasted or dropped photo leaves the focus where it was), the photo in its frame after a
// crop. Not while another page is open: the shell keeps this one mounted, only hidden.
function useSearchEnter(isActive: boolean, heading: RefObject<HTMLElement | null>, form: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const { target } = event;
      const page = heading.current?.closest("main");
      const isPage = target === document.body
        || (target instanceof Element && Boolean(page?.contains(target)) && !target.closest(OWNS_ENTER));
      if (!isPage || !isPageSearchKey(event)) return;
      event.preventDefault();
      form.current?.requestSubmit();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, heading, form]);
}

// A photo pasted or chosen in the file window leaves the focus where it was: on «Вибрати фото» after the kit's «Прибрати»
// or a click on it in Chrome, so Enter pressed that button and opened the file window instead of searching (owner's report
// 2026-12-09). A new photo with the focus in the photo field sends it to the heading, as «Очистити» does; one adding
// photos by keyboard tabs back to the field for the next (owner's choice).
function useFocusAfterPhoto(count: number, field: RefObject<HTMLElement | null>, heading: RefObject<HTMLElement | null>) {
  const previous = useRef(count);
  useEffect(() => {
    const isAdded = count > previous.current;
    previous.current = count;
    if (isAdded && field.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, [count, field, heading]);
}

// The search: photos, text, filters and settings on the left, the cards of the models found on the right. The shell keeps
// this page mounted while another one is open (src/app/Shell.tsx): the form and the paid results outlive a move in the
// menu, as on the old screen's tabs. isActive: it is the page on screen.
export function SearchPage({ isActive }: { isActive: boolean }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const photoFieldRef = useRef<HTMLDivElement>(null);
  // The first opening is a move like any other; the returns are useReturn's
  useFocusHeadingOnNavigation(heading, "search");
  useSearchEnter(isActive, heading, formRef);
  const resultsHeadingId = useId();

  const options = useLoad(fetchSearchOptions);
  const settingsLoad = useLoad(fetchSearchSettings);
  useReturn(isActive, heading, settingsLoad.refresh);
  const settings = useSearchSettings(useSettingsSource(settingsLoad));
  const photos = usePhotoChoice({ max: MAX_PHOTOS });
  useFocusAfterPhoto(photos.value.photos.length, photoFieldRef, heading);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<FilterState>(EMPTY_FILTERS);
  const [exact, setExact] = useState(EXACT_OFF);
  const search = useSearchRun({ query, photos, settings, onSettingsStale: () => void settingsLoad.refresh() });
  useAnnounceHidden(search.state, isActive);

  const loaded = options.state.kind === "ok" ? options.state.value : null;
  const { language } = useLanguage();
  const categories = useMemo(() => sharedCategoryIndex(loaded?.sharedCategories ?? [], language), [loaded, language]);
  // The screen picks no model (owner's decision 2026-12-01): the default one with a key, or the first with a key
  const filters = { ...form, model: loaded ? initialModel(loaded) : "" };

  const searchWith = (next: FilterState) => {
    setForm(next);
    void search.run(next, exactConditionsOf(exact, query));
  };
  // The results on screen are of another query than the form: a photo still being read makes it another one too
  const shown = shownOf(search.state);
  const isStale = shown !== null && (photos.loading > 0 || isStaleSearch(shown, query, photos.value.photos));
  // The choice goes back when its search shows no results: those on screen are still held as before. Unless «Очистити»
  // changed it meanwhile.
  const searchExact = async (next: ExactChoice) => {
    setExact(next);
    if (!await search.run(filters, exactConditionsOf(next, query))) setExact((current) => (current === next ? exact : current));
  };
  // The switch changes at once the results of the query on screen, as a tick does; with none, or with the query changed
  // since, it waits for «Шукати». The ticks go back to what it says.
  const switchExact = (isOn: boolean) => {
    const next = { isOn, picked: null };
    if (shown && !isStale && isSwitchFelt(shown.response, isOn)) void searchExact(next);
    else setExact(next);
  };
  const tick = (key: ConditionKey, isTicked: boolean, held: ConditionKey[]) =>
    void searchExact(withTick(exact, query, held, key, isTicked));
  // «Очистити» (feedback 2026-12-02, item 5; over the photo field, QueryPanel.tsx): photos, text, filters, «Додатково»
  // and the results; the run size, the order and the count of the cards stay, as from one search to the next. The form
  // mounts anew, so the photo field's own notes and an unadded category pick go too, and the button with them: the focus
  // goes to the heading. The menu keeps the search as it was (Shell.tsx).
  const [formKey, setFormKey] = useState(0);
  const clear = () => {
    photos.clear();
    setQuery("");
    setForm(EMPTY_FILTERS);
    setExact(EXACT_OFF);
    settings.reset();
    search.clear();
    setFormKey((current) => current + 1);
    heading.current?.focus({ preventScroll: true });
    announce(t("search.cleared"));
  };
  // «Нагору» (managers' feedback 2026-12-14, ToTopButton.tsx): the page from its top at once, as Home does, and the focus
  // on its heading, so the keyboard goes on from the form rather than from the end of the cards
  const toTop = () => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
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
          key={formKey}
          formRef={formRef}
          photoFieldRef={photoFieldRef}
          photos={photos}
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
          isExactOnly={exact.isOn}
          onExactOnly={switchExact}
          formError={search.formError}
          onSearch={() => {
            // Enter submits the form before the options come: as the button, it sends nothing then
            if (loaded) void search.run(filters, exactConditionsOf(exact, query));
          }}
          onClear={clear}
        />
        <section className="min-w-0 @4xl:col-span-2" aria-labelledby={resultsHeadingId}>
          <h2 id={resultsHeadingId} className="sr-only">{t("results.heading")}</h2>
          <SearchResults
            state={search.state}
            categories={categories}
            isStale={isStale}
            isBusy={search.isBusy}
            onApplyCategory={applyCategory}
            isExactAsked={exactConditionsOf(exact, query) !== undefined}
            running={search.running}
            onTick={tick}
          />
        </section>
      </div>
      <ToTopButton onTop={toTop} />
    </div>
  );
}
