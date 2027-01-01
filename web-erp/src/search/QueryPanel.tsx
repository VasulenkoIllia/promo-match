import { type KeyboardEvent, type RefObject, type SubmitEvent, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PhotoInput } from "@/components/erp/photo-input";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { PhotoChoiceState } from "@/hooks/use-photo-choice";
import { announce } from "@/lib/announce";
import { optionsOfKinds, SCOPE_KINDS, type SearchOptions } from "@/core/api";
import { type FilterState, parseMinStock, type SharedCategoryEntry } from "@/core/format";
import { type ErrorText, errorTextFor, searchErrorText } from "@/core/text";
import type { SearchSettingsChoice } from "@/core/useSearchSettings";
import { type Message, useWords } from "@/core/words";
import { ErrorNote } from "@/app/ErrorNote";
import { ScopeSwitch } from "@/app/ScopeSwitch";
import { isSearchKey, isTextFull, MAX_TEXT_CHARS, textCount } from "@/app/search-form";
import type { LoadState } from "@/app/use-load";
import { Filters } from "./Filters";

interface QueryPanelProps {
  // Enter away from the text submits it too (SearchPage.tsx, useSearchEnter)
  formRef: RefObject<HTMLFormElement | null>;
  // A new photo moves the focus out of the field (SearchPage.tsx, useFocusAfterPhoto)
  photoFieldRef: RefObject<HTMLDivElement | null>;
  photos: PhotoChoiceState;
  query: string;
  onQuery: (query: string) => void;
  options: LoadState<SearchOptions>;
  onRetryOptions: () => void;
  filters: FilterState;
  onFilters: (filters: FilterState) => void;
  categories: Map<string, SharedCategoryEntry>;
  settings: SearchSettingsChoice;
  isPending: boolean;
  // «Лише точні збіги» (app/exact-conditions.ts)
  isExactOnly: boolean;
  onExactOnly: (isOn: boolean) => void;
  formError: Message | null;
  onSearch: () => void;
  onClear: () => void;
}

// The search options could not be read: the filters say so, with the screen's words of the failure
function optionsError(error: unknown): ErrorText {
  const failed = errorTextFor(error, searchErrorText);
  return { ...failed, message: (words) => `${words.t("options.failed")} ${failed.message(words)}` };
}

// The query of a search: photos, the text, the filters and this page's own setting (Filters.tsx, «Додатково»)
export function QueryPanel(props: QueryPanelProps) {
  const { t } = useTranslation();
  const words = useWords();
  const { formRef, photoFieldRef, photos, query, onQuery, options, filters, onFilters, settings, isPending, formError, onSearch, onClear } = props;
  const queryId = useId();
  const exactId = useId();
  const scope = filters.scope ?? "suppliers";
  // The sources of the scope, and the shared categories counting its models
  const scopeOptions = useMemo(() => (options.kind === "ok" ? optionsOfKinds(options.value, SCOPE_KINDS[scope]) : null), [options, scope]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch();
  };

  // The counter changes with every key, so only the field filling up is read out
  const changeQuery = (next: string) => {
    onQuery(next);
    if (isTextFull(next) && !isTextFull(query)) announce(textCount(next)(words));
  };

  // A held Enter searches once
  const onQueryKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { key, shiftKey, keyCode, nativeEvent } = event;
    if (!isSearchKey({ key, shiftKey, keyCode, isComposing: nativeEvent.isComposing })) return;
    event.preventDefault();
    if (!event.repeat) event.currentTarget.form?.requestSubmit();
  };

  return (
    <form ref={formRef} className="space-y-6" aria-label={t("search.formLabel")} noValidate onSubmit={onSubmit}>
      {/* «Очистити» in the photo field's top corner, on the line of its name, where the managers asked for it (feedback
          2026-12-02, item 5): the kit's field has no place for an action, so it sits over it */}
      <div ref={photoFieldRef} className="relative">
        <PhotoInput photos={photos} label={t("photo.heading")} hint={t("photo.hint")} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="absolute top-3 right-3 touch-target"
          disabled={isPending}
          focusableWhenDisabled
          onClick={onClear}
        >
          {t("search.clear")}
        </Button>
      </div>
      <Field>
        <FieldLabel htmlFor={queryId}>{t("query.heading")}</FieldLabel>
        <Textarea
          id={queryId}
          rows={3}
          maxLength={MAX_TEXT_CHARS}
          placeholder={t("query.placeholder")}
          value={query}
          aria-describedby={`${queryId}-hint ${queryId}-count`}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={onQueryKeyDown}
        />
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <FieldDescription id={`${queryId}-hint`} className="nth-last-2:mt-0">{t("query.hint")}</FieldDescription>
          <FieldDescription id={`${queryId}-count`} className="tabular-nums">{textCount(query)(words)}</FieldDescription>
        </div>
      </Field>
      {/* Under the text it is about, apart from the filters, to be turned on and off at hand (owner's request 2026-12-22):
          «Шукати» stands below every filter, two screens down on a laptop */}
      <Field orientation="horizontal">
        <Switch
          id={exactId}
          className="pointer-coarse:touch-target"
          checked={props.isExactOnly}
          disabled={isPending}
          aria-describedby={`${exactId}-hint`}
          onCheckedChange={props.onExactOnly}
        />
        <FieldContent>
          <FieldLabel htmlFor={exactId}>{t("exact.switch")}</FieldLabel>
          <FieldDescription id={`${exactId}-hint`}>{t("exact.switchHint")}</FieldDescription>
        </FieldContent>
      </Field>
      {options.kind === "loading" ? <p className="text-sm text-muted-foreground">{t("options.loading")}</p> : null}
      {options.kind === "error" ? (
        <ErrorNote error={optionsError(options.error)}>
          <Button variant="outline" size="sm" className="relative touch-target" onClick={props.onRetryOptions}>{t("common.retry")}</Button>
        </ErrorNote>
      ) : null}
      {scopeOptions ? (
        <>
          {/* Another scope starts without the sources, categories and offers of the other one (no competitor marks an
              offer); nothing is searched until asked */}
          <ScopeSwitch
            scope={scope}
            onChange={(next) => onFilters({ ...filters, scope: next, sources: [], supplierCategories: [], sharedCategories: [], offers: [] })}
          />
          <Filters
            options={scopeOptions}
            value={filters}
            onChange={onFilters}
            categories={props.categories}
            isMinStockInvalid={parseMinStock(filters.minStock) === "invalid"}
            settings={settings}
          />
        </>
      ) : null}
      <div className="space-y-2">
        <Button type="submit" disabled={isPending || options.kind !== "ok"} focusableWhenDisabled aria-busy={isPending || undefined}>
          {isPending ? <Spinner aria-hidden /> : null}
          {isPending ? t("search.pending") : t("search.button")}
        </Button>
        {formError ? <FieldError>{formError(words)}</FieldError> : null}
      </div>
    </form>
  );
}
