import { memo, useCallback, useId, useMemo, useState } from "react";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import { ProductGrid } from "@/components/erp/product-grid";
import { LoadingFallback } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { STATUS_ICONS } from "@/lib/icons";
import type { ChosenPhoto } from "@/lib/photo-choice";
import type { FactFilters, Grade, ModelLink, SearchResult } from "@/core/api";
import { countChoices, DEFAULT_RESULT_COUNT, gradeBody, type SharedCategoryEntry, withGrade } from "@/core/format";
import { settingsText } from "@/core/settings-text";
import { colorOrder, DEFAULT_ORDER, isResultOrder, PLAIN_ORDERS, type ResultOrder, sortResults, withOrderPhoto } from "@/core/sort";
import { colorGroupNames, text } from "@/core/text";
import { removeGrade, setGrade } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useOwnProducts } from "@/app/own-products";
import { resultsViewOf, type ShownSearch, shownOf } from "@/app/search-form";
import { FeatureCheckNote, QueryParseNote } from "./QueryParseNote";
import { type CardItem, ResultCard } from "./ResultCard";
import type { PhotoSearchState } from "./use-search";

const NO_RESULTS: SearchResult[] = [];
const NO_LINKS: ModelLink[] = [];
const keyOf = (item: CardItem) => item.result.modelId;
// The colours the order picker offers
const COLOR_NAMES = colorGroupNames();
const ORDER_ITEMS = [
  ...PLAIN_ORDERS.map((order) => ({ value: order, label: text.results.orders[order] })),
  ...COLOR_NAMES.map(([group, name]) => ({ value: colorOrder(group), label: text.results.colorFirst(name) })),
];

function Warning({ children }: { children: string }) {
  const Icon = STATUS_ICONS.warning;
  return (
    // A note on the results, not an alert: it is read with them rather than breaking in after each search
    <Alert variant="warning" role="note">
      <Icon aria-hidden />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

interface ControlsProps {
  order: ResultOrder;
  onOrder: (order: ResultOrder) => void;
  found: number;
  count: number;
  onCount: (count: number) => void;
}

// The order of the models shown (core/sort.ts) sorts what the count shows, not all a search found; neither is a new search
function Controls({ order, onOrder, found, count, onCount }: ControlsProps) {
  const ids = { order: useId(), count: useId() };
  const choices = countChoices(found);
  return (
    <div className="flex flex-wrap items-end gap-3">
      {found > 1 ? (
        <div className="space-y-1">
          <label htmlFor={ids.order} className="text-sm font-medium">{text.results.order}</label>
          <Select items={ORDER_ITEMS} value={order} onValueChange={(next) => typeof next === "string" && isResultOrder(next) && onOrder(next)}>
            <SelectTrigger id={ids.order} className="min-w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PLAIN_ORDERS.map((each) => <SelectItem key={each} value={each}>{text.results.orders[each]}</SelectItem>)}
              <SelectGroup>
                <SelectLabel>{text.results.colorGroup}</SelectLabel>
                {COLOR_NAMES.map(([group, name]) => (
                  <SelectItem key={group} value={colorOrder(group)}>{text.results.colorFirst(name)}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {choices.length > 1 ? (
        <div className="space-y-1">
          <label htmlFor={ids.count} className="text-sm font-medium">{text.results.count}</label>
          <Select
            items={choices.map((choice) => ({ value: choice, label: String(choice) }))}
            value={count}
            onValueChange={(next) => typeof next === "number" && onCount(next)}
          >
            <SelectTrigger id={ids.count} className="min-w-20"><SelectValue /></SelectTrigger>
            <SelectContent>
              {choices.map((choice) => <SelectItem key={choice} value={choice}>{choice}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}

interface ResultCardsProps {
  results: SearchResult[];
  search: ShownSearch<ChosenPhoto>;
}

// Memoized: typing in the query panel re-renders the page, not the cards (up to 100 of them). The grades live here
// rather than in a card: a card a smaller count hides comes back with its grade, and a new search draws this anew.
const ResultCards = memo(function ResultCards({ results, search }: ResultCardsProps) {
  const { linksOfModels } = useOwnProducts();
  const [grades, setGrades] = useState<ReadonlyMap<number, Grade>>(new Map());

  const changeGrade = useCallback(async (result: SearchResult, grade: Grade | null) => {
    const { searchId, model } = search.response;
    if (grade) {
      const made = { text: search.query, hasPhoto: search.photos.length > 0, model, filters: search.filters };
      await setGrade(searchId, result.modelId, gradeBody(grade, made, result));
    } else {
      await removeGrade(searchId, result.modelId);
    }
    setGrades((current) => withGrade(current, result.modelId, grade));
  }, [search]);

  const items = useMemo(() => results.map((result): CardItem => ({
    result, grade: grades.get(result.modelId) ?? null, links: linksOfModels.get(result.modelId) ?? NO_LINKS,
  })), [results, grades, linksOfModels]);
  const renderItem = useCallback((item: CardItem) => <ResultCard {...item} onGrade={changeGrade} />, [changeGrade]);

  if (!results.length) return <p className="text-sm text-muted-foreground">{text.results.empty}</p>;
  return (
    <ProductGrid items={items} getKey={keyOf} renderItem={renderItem} label={text.results.heading} />
  );
});

interface SearchResultsProps {
  state: PhotoSearchState;
  categories: Map<string, SharedCategoryEntry>;
  // The form as it is now, to tell whether the search shown still matches it
  query: string;
  photos: readonly ChosenPhoto[];
  // A search is on its way, its photos still encoded too: the status line says so and the suggestions wait for it
  isBusy: boolean;
  onApplyCategory: (code: string) => void;
  onApplyFact: (facts: FactFilters) => void;
}

export function SearchResults({ state, categories, query, photos, isBusy, onApplyCategory, onApplyFact }: SearchResultsProps) {
  const { hasMarksFailed } = useOwnProducts();
  // Both stay from one search to the next: a manager picks them once
  const [count, setCount] = useState(DEFAULT_RESULT_COUNT);
  const [order, setOrder] = useState<ResultOrder>(DEFAULT_ORDER);
  const shown = useMemo(() => shownOf(state), [state]);
  const found = shown ? shown.response.results : NO_RESULTS;
  // The count picked may be past what this search has, or between its choices
  const visibleCount = countChoices(found.length).find((choice) => choice >= count) ?? found.length;
  const sorted = useMemo(() => sortResults(found.slice(0, visibleCount), order).map((result) => withOrderPhoto(result, order)),
    [found, visibleCount, order]);

  const view = resultsViewOf(state, isBusy);
  if (view === "idle") return <p className="text-sm text-muted-foreground">{text.search.idle}</p>;
  if (view === "error" && state.kind === "error") return <ErrorNote error={state.error} />;
  // While a search runs, the line below says so with a spinner over the results of the last one, which say they are busy:
  // the cards keep their full contrast, as the kit's lists do
  return (
    <div className="space-y-4">
      {/* The failure goes from the press of the next search on, as it does with no results under it */}
      {state.kind === "error" && shown && !isBusy ? <ErrorNote error={{ ...state.error, message: `${state.error.message} ${text.search.previousShown}` }} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="flex items-center gap-2 text-sm" role="status">
          {isBusy && shown ? <Spinner aria-hidden /> : null}
          {isBusy ? text.search.pending
            : shown ? text.results.summary(visibleCount, shown.response.tookMs, shown.response.model) : null}
        </p>
        <Controls
          order={order}
          onOrder={setOrder}
          found={found.length}
          count={visibleCount}
          onCount={setCount}
        />
      </div>
      {view === "loading" ? <LoadingFallback label={text.search.pending} className="py-12" /> : null}
      {shown ? (
        // Busy while the next search runs, apart from the status line above: a busy parent may keep it from being said.
        // A note or a card that fails to draw takes the results with it, not the form, which keeps the query and photos.
        <div className="space-y-4" aria-busy={isBusy}>
          <ErrorBoundary key={shown.id} headingLevel={3}>
            {shown.response.queryParse ? (
              <QueryParseNote
                parse={shown.response.queryParse}
                categories={categories}
                appliedCategories={shown.categories}
                appliedFacts={shown.facts}
                hasCodeHit={shown.response.results.some((result) => result.matchedCode !== null)}
                isPending={isBusy}
                isStale={shown.query !== query.trim() || shown.photos !== photos}
                onApplyCategory={onApplyCategory}
                onApplyFact={onApplyFact}
              />
            ) : null}
            {shown.response.featureChecks ? <FeatureCheckNote checks={shown.response.featureChecks} /> : null}
            {shown.response.settings && shown.response.changedSettings?.length ? (
              <p className="text-sm text-muted-foreground">{settingsText.changedNote(shown.response.changedSettings, shown.response.settings)}</p>
            ) : null}
            {!shown.response.isComplete ? <Warning>{text.results.incomplete}</Warning> : null}
            {shown.response.hasCloseMatch === false ? <Warning>{text.results.noCloseMatch}</Warning> : null}
            {hasMarksFailed ? <Warning>{text.own.marksFailed}</Warning> : null}
            {found.some((result) => result.confidence) ? (
              <p className="text-sm text-muted-foreground">
                {text.results.confidenceNote}
                {shown.photos.length > 0 ? ` ${text.results.confidenceNotePhoto}` : ""}
              </p>
            ) : null}
            <ResultCards results={sorted} search={shown} />
          </ErrorBoundary>
        </div>
      ) : null}
    </div>
  );
}
