import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { ACTION_ICONS, LAYOUT_ICONS } from "@/lib/icons";
import { optionsOfKinds, type SourceKind } from "@/core/api";
import { CATALOG_ORDERS, CATALOG_SCOPES, type CatalogBody, type CatalogOrder, type CatalogScope } from "@/core/catalog-api";
import {
  catalogBodyOf, type CatalogForm, catalogParamsOf, type CatalogState, catalogStateOf, type CatalogView,
  EMPTY_CATALOG_FORM, EMPTY_CATALOG_STATE, hasFilters, withModel,
} from "@/core/catalog-query";
import { sharedCategoryIndex } from "@/core/format";
import { errorTextFor, searchErrorText, text } from "@/core/text";
import { fetchCatalogPage, fetchSearchOptions } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { usePageHeading } from "@/app/page-heading";
import { useLoad } from "@/app/use-load";
import { CatalogFilters } from "@/catalog/CatalogFilters";
import { CatalogResults } from "@/catalog/CatalogResults";
import { isFromList } from "@/catalog/model-link";
import { ModelSheet } from "@/catalog/ModelSheet";

// The sources each scope lists in the filters
const SCOPE_KINDS: Record<CatalogScope, readonly SourceKind[]> = {
  suppliers: ["supplier"], competitors: ["competitor"], all: ["supplier", "competitor"],
};

const VIEWS: { view: CatalogView; icon: (typeof LAYOUT_ICONS)[keyof typeof LAYOUT_ICONS] }[] = [
  { view: "grid", icon: LAYOUT_ICONS.cards },
  { view: "table", icon: LAYOUT_ICONS.table },
];

// One page of the catalogue, read again whenever the address asks for another; the page shown stays until the next comes
function useCatalogPage(body: CatalogBody) {
  const key = JSON.stringify(body);
  const load = useCallback(
    (signal: AbortSignal) => fetchCatalogPage(JSON.parse(key) as CatalogBody, signal).then((page) => ({ key, page })),
    [key],
  );
  const loaded = useLoad(load);
  return { ...loaded, isRefreshing: loaded.state.kind === "ok" && loaded.state.value.key !== key };
}

// The form as typed; the address holds what was applied, and a move in the history puts that back in the form. A form
// belongs to its scope: another scope starts from what it applied, not from boxes of the other's sources
function useDraft(applied: CatalogForm, scope: CatalogScope) {
  const appliedKey = catalogParamsOf({ ...EMPTY_CATALOG_STATE, scope, form: applied }).toString();
  const [draft, setDraft] = useState(applied);
  const [draftFor, setDraftFor] = useState(appliedKey);
  if (draftFor !== appliedKey) {
    setDraftFor(appliedKey);
    setDraft(applied);
  }
  return [draft, setDraft] as const;
}

// Whose models (decision 2026-11-30): another scope starts from its first page, without the sources of the other one
function ScopeSwitch({ state, go }: { state: CatalogState; go: (next: CatalogState) => void }) {
  const { t } = useTranslation();
  const choose = (scope: CatalogScope) => {
    if (scope === state.scope) return;
    go({ ...state, scope, page: 1, modelId: null, form: { ...state.form, sources: [], supplierCategories: [], sharedCategories: [] } });
  };
  return (
    <div role="group" aria-label={t("catalog.scope")} className="flex flex-wrap gap-1">
      {CATALOG_SCOPES.map((scope) => (
        <Button
          key={scope}
          variant={state.scope === scope ? "secondary" : "ghost"}
          aria-pressed={state.scope === scope}
          onClick={() => choose(scope)}
        >
          {t(`catalog.scopes.${scope}`)}
        </Button>
      ))}
    </div>
  );
}

function Toolbar({ state, go }: { state: CatalogState; go: (next: CatalogState) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <ScopeSwitch state={state} go={go} />
      <Field className="w-auto min-w-56">
        <FieldLabel htmlFor={id}>{t("catalog.order")}</FieldLabel>
        <FormSelect<CatalogOrder>
          id={id}
          items={CATALOG_ORDERS.map((order) => ({ value: order, label: t(`catalog.orders.${order}`) }))}
          value={state.order}
          onValueChange={(order) => go({ ...state, order, page: 1 })}
        />
      </Field>
      <div role="group" aria-label={t("catalog.view")} className="flex gap-1">
        {VIEWS.map(({ view, icon: Icon }) => (
          <Button
            key={view}
            variant={state.view === view ? "secondary" : "ghost"}
            aria-pressed={state.view === view}
            onClick={() => go({ ...state, view })}
          >
            <Icon aria-hidden />
            {t(`catalog.views.${view}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}

// The catalogue's state in the address, and the moves in it
function useCatalogAddress() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = useMemo(() => catalogStateOf(params), [params]);
  // The same address again adds no entry to the history: «Показати» with nothing changed, a reset of no filters
  const go = useCallback((next: CatalogState, isReplace = false) => {
    const nextParams = catalogParamsOf(next);
    setParams(nextParams, { replace: isReplace || nextParams.toString() === params.toString() });
  }, [params, setParams]);
  // The cards' links change with the list, not with the card open over it
  const listSearch = catalogParamsOf({ ...state, modelId: null }).toString();
  const hrefOf = useCallback((modelId: number) => withModel(listSearch, modelId), [listSearch]);
  const closeModel = () => {
    if (isFromList(location.state)) void navigate(-1);
    else go({ ...state, modelId: null }, true);
  };
  return { state, go, hrefOf, closeModel };
}

// A page past the last (an address typed by hand, a catalogue grown shorter) moves to the last, in place of its entry
function usePastEnd(catalog: ReturnType<typeof useCatalogPage>, state: CatalogState, go: (next: CatalogState, isReplace?: boolean) => void) {
  const shown = catalog.state.kind === "ok" && !catalog.isRefreshing ? catalog.state.value.page : null;
  const isPastEnd = Boolean(shown && !shown.items.length && shown.total > 0);
  const lastPage = shown ? Math.max(1, Math.ceil(shown.total / shown.pageSize)) : 1;
  useEffect(() => {
    if (isPastEnd && state.page > lastPage) go({ ...state, page: lastPage }, true);
  }, [isPastEnd, lastPage, state, go]);
  return isPastEnd;
}

// The catalogue (decision 2026-11-29): what is in the database, filtered, as cards or a table, a page of 48 at a time,
// the model's card in a side panel; the suppliers' by default, the competitors' behind the switch (2026-11-30). The
// scope, the filters, the order, the page and the card open live in the address.
export function CatalogPage() {
  const { t } = useTranslation();
  const { state, go, hrefOf, closeModel } = useCatalogAddress();
  const [draft, setDraft] = useDraft(state.form, state.scope);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const filtersId = useId();
  const list = useRef<HTMLElement>(null);
  const options = useLoad(fetchSearchOptions);
  const catalog = useCatalogPage(useMemo(() => catalogBodyOf(state), [state]));
  const isPastEnd = usePastEnd(catalog, state, go);
  const heading = usePageHeading(catalog.state.kind !== "loading");
  const allOptions = options.state.kind === "ok" ? options.state.value : null;
  const loaded = useMemo(() => (allOptions ? optionsOfKinds(allOptions, SCOPE_KINDS[state.scope]) : null), [allOptions, state.scope]);
  const categories = useMemo(() => sharedCategoryIndex(loaded?.sharedCategories ?? []), [loaded]);

  // After «Показати», a reset or another page the focus and the view go to the list, whose new state is said there; on
  // a phone the filters fold away first, so the list's top is measured where it will be
  const showList = () => {
    flushSync(() => setIsFiltersOpen(false));
    // A list taller than the window is already "in view" for focus alone, so the scroll is asked for its top
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  };
  const resetFilters = () => {
    setDraft(EMPTY_CATALOG_FORM);
    go({ ...state, form: EMPTY_CATALOG_FORM, page: 1, modelId: null });
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("catalog.title")} description={t("catalog.description")} headingRef={heading} />
      <div className="grid gap-6 @4xl:grid-cols-3">
        <div className="space-y-3">
          <Button
            variant="outline"
            className="w-full @4xl:hidden"
            aria-expanded={isFiltersOpen}
            aria-controls={filtersId}
            onClick={() => setIsFiltersOpen((isOpen) => !isOpen)}
          >
            <ACTION_ICONS.filter aria-hidden />
            {t("catalog.filters")}
          </Button>
          <div id={filtersId} className={isFiltersOpen ? "block" : "hidden @4xl:block"}>
            {options.state.kind === "loading" ? <p className="text-sm text-muted-foreground">{text.options.loading}</p> : null}
            {options.state.kind === "error" ? (
              <ErrorNote error={errorTextFor(options.state.error, searchErrorText)}>
                <Button variant="outline" size="sm" className="relative touch-target" onClick={options.reload}>{t("common.retry")}</Button>
              </ErrorNote>
            ) : null}
            {loaded ? (
              <CatalogFilters
                scope={state.scope}
                options={loaded}
                categories={categories}
                value={draft}
                onChange={setDraft}
                onApply={() => {
                  go({ ...state, form: draft, page: 1, modelId: null });
                  showList();
                }}
                onReset={resetFilters}
              />
            ) : null}
          </div>
        </div>
        <section
          ref={list}
          tabIndex={-1}
          className="min-w-0 scroll-mt-4 space-y-4 outline-none @4xl:col-span-2"
          aria-label={t("catalog.listLabel")}
        >
          <Toolbar state={state} go={go} />
          <CatalogResults
            state={catalog.state}
            isRefreshing={catalog.isRefreshing}
            view={state.view}
            isFiltered={hasFilters(state.form)}
            onResetFilters={() => {
              // The button pressed goes with the state it was in
              resetFilters();
              showList();
            }}
            onRetry={catalog.reload}
            onPageChange={(page) => {
              go({ ...state, page }, isPastEnd);
              // A page past the last is moved from on its own (the table's pager too), with no move of the focus
              if (!isPastEnd) showList();
            }}
            hrefOf={hrefOf}
          />
        </section>
      </div>
      <ModelSheet modelId={state.modelId} onClose={closeModel} hrefOf={hrefOf} />
    </div>
  );
}
