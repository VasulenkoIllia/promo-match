import { memo, useCallback, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/components/erp/error-boundary";
import { ProductGrid } from "@/components/erp/product-grid";
import { LoadingFallback } from "@/components/erp/page-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { STATUS_ICONS } from "@/lib/icons";
import type { ChosenPhoto } from "@/lib/photo-choice";
import type { ConditionKey, Grade, ModelLink, SearchResult } from "@/core/api";
import { countChoices, DEFAULT_RESULT_COUNT, gradeBody, type SharedCategoryEntry, withGrade } from "@/core/format";
import { askedPrice, withPriceMark } from "@/core/price-match";
import { MAX_QUANTITY, parseQuantity, withQuantityPrices } from "@/core/quantity-price";
import { colorOrder, DEFAULT_ORDER, isResultOrder, PLAIN_ORDERS, type ResultOrder, sortResults, withOrderPhoto } from "@/core/sort";
import { changedNoteText } from "@/core/settings-text";
import { COLOR_GROUPS, colorName, resultsSummaryText } from "@/core/text";
import { useWords, type Words } from "@/core/words";
import { removeGrade, setGrade } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { useOwnProducts } from "@/app/own-products";
import type { AskedSearch } from "@/app/exact-conditions";
import { resultsViewOf, type ShownSearch, shownOf } from "@/app/search-form";
import { ExactConditions } from "./ExactConditions";
import { FeatureCheckNote, QueryParseNote } from "./QueryParseNote";
import { type CardItem, ResultCard } from "./ResultCard";
import type { PhotoSearchState } from "./use-search";

const NO_RESULTS: SearchResult[] = [];
const NO_LINKS: ModelLink[] = [];
const keyOf = (item: CardItem) => item.result.modelId;
// What the order picker offers: the plain orders, then a colour first for each colour group
function orderItems(words: Words) {
  return [
    ...PLAIN_ORDERS.map((order) => ({ value: order, label: words.t(`results.orders.${order}`) })),
    ...COLOR_GROUPS.map((group) => ({ value: colorOrder(group), label: words.t("results.colorFirst", { name: colorName(words, group) }) })),
  ];
}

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
  // The run size field as typed (core/quantity-price.ts)
  quantity: string;
  onQuantity: (quantity: string) => void;
  order: ResultOrder;
  onOrder: (order: ResultOrder) => void;
  found: number;
  count: number;
  onCount: (count: number) => void;
}

// The order of the models shown (core/sort.ts) sorts what the count shows, not all a search found; the run size prices
// them (core/quantity-price.ts). None of them is a new search.
function Controls({ quantity, onQuantity, order, onOrder, found, count, onCount }: ControlsProps) {
  const words = useWords();
  const { t } = words;
  const orders = useMemo(() => orderItems(words), [words]);
  const ids = { quantity: useId(), order: useId(), count: useId() };
  const choices = countChoices(found);
  const isQuantityInvalid = parseQuantity(quantity) === "invalid";
  return (
    <div className="flex flex-wrap items-start gap-3">
      {found > 0 ? (
        <Field className="w-32 gap-1" data-invalid={isQuantityInvalid || undefined}>
          <FieldLabel htmlFor={ids.quantity}>{t("results.quantity")}</FieldLabel>
          {/* Text, not number: a number field reports "" for "-" or "1e", and the prices would go back silently */}
          <Input
            id={ids.quantity}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            aria-invalid={isQuantityInvalid || undefined}
            aria-describedby={isQuantityInvalid ? `${ids.quantity}-error` : undefined}
            onChange={(event) => onQuantity(event.target.value)}
          />
          {isQuantityInvalid ? <FieldError id={`${ids.quantity}-error`}>{t("results.quantityInvalid", { max: MAX_QUANTITY })}</FieldError> : null}
        </Field>
      ) : null}
      {found > 1 ? (
        <div className="space-y-1">
          <label htmlFor={ids.order} className="text-sm font-medium">{t("results.order")}</label>
          <Select items={orders} value={order} onValueChange={(next) => typeof next === "string" && isResultOrder(next) && onOrder(next)}>
            <SelectTrigger id={ids.order} className="min-w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PLAIN_ORDERS.map((each) => <SelectItem key={each} value={each}>{t(`results.orders.${each}`)}</SelectItem>)}
              <SelectGroup>
                <SelectLabel>{t("results.colorGroup")}</SelectLabel>
                {COLOR_GROUPS.map((group) => (
                  <SelectItem key={group} value={colorOrder(group)}>{t("results.colorFirst", { name: colorName(words, group) })}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {choices.length > 1 ? (
        <div className="space-y-1">
          <label htmlFor={ids.count} className="text-sm font-medium">{t("results.count")}</label>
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
  quantity: number | undefined;
}

// Memoized: typing in the query panel re-renders the page, not the cards (up to 100 of them); a new run size draws them
// all, as their prices change. The grades live here
// rather than in a card: a card a smaller count hides comes back with its grade, and a new search draws this anew.
const ResultCards = memo(function ResultCards({ results, search, quantity }: ResultCardsProps) {
  const { t } = useTranslation();
  const { linksOfModels } = useOwnProducts();
  const [grades, setGrades] = useState<ReadonlyMap<number, Grade>>(new Map());

  const changeGrade = useCallback(async (result: SearchResult, grade: Grade | null) => {
    const { searchId, model } = search.response;
    if (grade) {
      const made = { text: search.query, hasPhoto: search.photos.length > 0, model, filters: search.filters };
      // As the search said it: a run size reads the price's mark again on the screen only (core/price-match.ts)
      const found = search.response.results.find((each) => each.modelId === result.modelId) ?? result;
      await setGrade(searchId, result.modelId, gradeBody(grade, made, found));
    } else {
      await removeGrade(searchId, result.modelId);
    }
    setGrades((current) => withGrade(current, result.modelId, grade));
  }, [search]);

  const items = useMemo(() => results.map((result): CardItem => ({
    result, grade: grades.get(result.modelId) ?? null, links: linksOfModels.get(result.modelId) ?? NO_LINKS, quantity,
  })), [results, grades, linksOfModels, quantity]);
  const renderItem = useCallback((item: CardItem) => <ResultCard {...item} onGrade={changeGrade} />, [changeGrade]);

  if (!results.length) {
    return <p className="text-sm text-muted-foreground">{t(search.response.exact?.together === 0 ? "exact.empty" : "results.empty")}</p>;
  }
  return (
    <ProductGrid items={items} getKey={keyOf} renderItem={renderItem} label={t("results.heading")} />
  );
});

interface SearchResultsProps {
  state: PhotoSearchState;
  categories: Map<string, SharedCategoryEntry>;
  // The photos or the text of the form changed since the search shown
  isStale: boolean;
  // A search is on its way, its photos still encoded too: the status line says so and the suggestions wait for it
  isBusy: boolean;
  onApplyCategory: (code: string) => void;
  // The form asks for exact matches now; the search on its way; a tick of a condition pressed (app/exact-conditions.ts)
  isExactAsked: boolean;
  running: AskedSearch | null;
  onTick: (key: ConditionKey, isTicked: boolean, held: ConditionKey[]) => void;
}

export function SearchResults({ state, categories, isStale, isBusy, onApplyCategory, isExactAsked, running, onTick }: SearchResultsProps) {
  const words = useWords();
  const { t } = words;
  const { hasMarksFailed } = useOwnProducts();
  // All three stay from one search to the next: a manager picks them once
  const [count, setCount] = useState(DEFAULT_RESULT_COUNT);
  const [order, setOrder] = useState<ResultOrder>(DEFAULT_ORDER);
  const [quantityField, setQuantityField] = useState("");
  const parsedQuantity = parseQuantity(quantityField);
  const quantity = parsedQuantity === "invalid" ? undefined : parsedQuantity;
  const shown = useMemo(() => shownOf(state), [state]);
  const found = shown ? shown.response.results : NO_RESULTS;
  // The count picked may be past what this search has, or between its choices
  const visibleCount = countChoices(found.length).find((choice) => choice >= count) ?? found.length;
  const priceAsked = askedPrice(shown?.response.queryParse ?? null);
  // Priced for the run size before the order, so «price» sorts by the run size's prices; apart, so a new order or count
  // keeps the results the cards are memoized by
  const priced = useMemo(() => found.map((result) => withPriceMark(withQuantityPrices(result, quantity), priceAsked)),
    [found, quantity, priceAsked]);
  const sorted = useMemo(() => sortResults(priced.slice(0, visibleCount), order).map((result) => withOrderPhoto(result, order)),
    [priced, visibleCount, order]);

  const view = resultsViewOf(state, isBusy);
  if (view === "idle") return <p className="text-sm text-muted-foreground">{t("search.idle")}</p>;
  if (view === "error" && state.kind === "error") return <ErrorNote error={state.error} />;
  // While a search runs, the line below says so with a spinner over the results of the last one, which say they are busy:
  // the cards keep their full contrast, as the kit's lists do
  return (
    <div className="space-y-4">
      {/* The failure goes from the press of the next search on, as it does with no results under it */}
      {state.kind === "error" && shown && !isBusy ? <ErrorNote error={{ ...state.error, message: (each) => `${state.error.message(each)} ${each.t("search.previousShown")}` }} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="flex items-center gap-2 text-sm" role="status">
          {isBusy && shown ? <Spinner aria-hidden /> : null}
          {isBusy ? t("search.pending")
            : shown ? resultsSummaryText(words, visibleCount, shown.response.tookMs) : null}
        </p>
        <Controls
          quantity={quantityField}
          onQuantity={setQuantityField}
          order={order}
          onOrder={setOrder}
          found={found.length}
          count={visibleCount}
          onCount={setCount}
        />
      </div>
      {view === "loading" ? <LoadingFallback label={t("search.pending")} className="py-12" /> : null}
      {shown ? (
        // Busy while the next search runs, apart from the status line above: a busy parent may keep it from being said.
        // A note or a card that fails to draw takes the results with it, not the form, which keeps the query and photos.
        <div className="space-y-4" aria-busy={isBusy}>
          {/* Kept from one search of a text to the next, unlike the cards: the focus stays on the tick pressed */}
          <ErrorBoundary key={`conditions:${shown.query}`} headingLevel={3}>
            <ExactConditions shown={shown} isAsked={isExactAsked} running={running} isPending={isBusy} isStale={isStale} onTick={onTick} />
          </ErrorBoundary>
          <ErrorBoundary key={`results:${shown.id}`} headingLevel={3}>
            {shown.response.queryParse ? (
              <QueryParseNote
                parse={shown.response.queryParse}
                categories={categories}
                appliedCategories={shown.categories}
                hasCodeHit={shown.response.results.some((result) => result.matchedCode !== null)}
                isPending={isBusy}
                isStale={isStale}
                onApplyCategory={onApplyCategory}
              />
            ) : null}
            {shown.response.featureChecks ? <FeatureCheckNote checks={shown.response.featureChecks} /> : null}
            {shown.response.settings && shown.response.changedSettings?.length ? (
              <p className="text-sm text-muted-foreground">{changedNoteText(words, shown.response.changedSettings, shown.response.settings)}</p>
            ) : null}
            {!shown.response.isComplete ? <Warning>{t("results.incomplete")}</Warning> : null}
            {shown.response.hasCloseMatch === false ? <Warning>{t("results.noCloseMatch")}</Warning> : null}
            {hasMarksFailed ? <Warning>{t("ownLink.marksFailed")}</Warning> : null}
            {found.some((result) => result.confidence) ? (
              <p className="text-sm text-muted-foreground">
                {t("results.confidenceNote")}
                {shown.photos.length > 0 ? ` ${t("results.confidenceNotePhoto")}` : ""}
              </p>
            ) : null}
            <ResultCards results={sorted} search={shown} quantity={quantity} />
          </ErrorBoundary>
        </div>
      ) : null}
    </div>
  );
}
