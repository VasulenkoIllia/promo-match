import { type KeyboardEvent, type RefObject, type SubmitEvent, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PhotoInput } from "@/components/erp/photo-input";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { PhotoChoiceState } from "@/hooks/use-photo-choice";
import { optionsOfKinds, SCOPE_KINDS, type SearchOptions } from "@/core/api";
import { type FilterState, parseMinStock, type SharedCategoryEntry } from "@/core/format";
import { type ErrorText, errorTextFor, searchErrorText, text } from "@/core/text";
import type { SearchSettingsChoice } from "@/core/useSearchSettings";
import { ErrorNote } from "@/app/ErrorNote";
import { ScopeSwitch } from "@/app/ScopeSwitch";
import { isSearchKey, MAX_TEXT_CHARS } from "@/app/search-form";
import type { LoadState } from "@/app/use-load";
import { Filters } from "./Filters";

interface QueryPanelProps {
  // Enter away from the text submits it too (SearchPage.tsx, useSearchEnter)
  formRef: RefObject<HTMLFormElement | null>;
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
  formError: string | null;
  onSearch: () => void;
  onClear: () => void;
}

// The search options could not be read: the filters say so, with the screen's words of the failure
function optionsError(error: unknown): ErrorText {
  const failed = errorTextFor(error, searchErrorText);
  return { ...failed, message: `${text.options.failed} ${failed.message}` };
}

// The query of a search: photos, the text, the filters and this page's own setting (Filters.tsx, «Додатково»)
export function QueryPanel(props: QueryPanelProps) {
  const { t } = useTranslation();
  const { formRef, photos, query, onQuery, options, filters, onFilters, settings, isPending, formError, onSearch, onClear } = props;
  const queryId = useId();
  const scope = filters.scope ?? "suppliers";
  // The sources of the scope, and the shared categories counting its models
  const scopeOptions = useMemo(() => (options.kind === "ok" ? optionsOfKinds(options.value, SCOPE_KINDS[scope]) : null), [options, scope]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch();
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
      <div className="relative">
        <PhotoInput photos={photos} label={text.photo.heading} hint={text.photo.hint} />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="absolute top-3 right-3 touch-target"
          disabled={isPending}
          focusableWhenDisabled
          onClick={onClear}
        >
          {text.search.clear}
        </Button>
      </div>
      <Field>
        <FieldLabel htmlFor={queryId}>{text.query.heading}</FieldLabel>
        <Textarea
          id={queryId}
          rows={3}
          maxLength={MAX_TEXT_CHARS}
          placeholder={text.query.placeholder}
          value={query}
          aria-describedby={`${queryId}-hint`}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={onQueryKeyDown}
        />
        <FieldDescription id={`${queryId}-hint`}>{text.query.hint}</FieldDescription>
      </Field>
      {options.kind === "loading" ? <p className="text-sm text-muted-foreground">{text.options.loading}</p> : null}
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
          {isPending ? text.search.pending : text.search.button}
        </Button>
        {formError ? <FieldError>{formError}</FieldError> : null}
      </div>
    </form>
  );
}
