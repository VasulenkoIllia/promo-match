import { type SubmitEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { FormSelect } from "@/components/erp/form-select";
import { PageHeader } from "@/components/erp/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ACTION_ICONS } from "@/lib/icons";
import { OWN_PRODUCT_ORDERS, type OwnProductOrder, type OwnProductsQuery } from "@/core/assortment-api";
import {
  type AssortmentForm, type AssortmentState, assortmentParamsOf, assortmentQueryOf, assortmentStateOf, EMPTY_ASSORTMENT_FORM,
  hasAssortmentFilters, withProduct,
} from "@/core/assortment-query";
import { type ErrorText, errorTextFor, ownProductErrorOf, searchErrorText } from "@/core/text";
import { fetchOwnProductsPage, fetchSearchOptions } from "@/app/api";
import { ErrorNote } from "@/app/ErrorNote";
import { MAX_CODE_CHARS, MAX_NAME_CHARS, useOwnProducts } from "@/app/own-products";
import { usePageHeading } from "@/app/page-heading";
import { useLoad } from "@/app/use-load";
import { isFromList } from "@/catalog/model-link";
import { AssortmentFilters } from "@/own-products/AssortmentFilters";
import { AssortmentResults } from "@/own-products/AssortmentResults";
import { ProductSheet } from "@/own-products/ProductSheet";

// A product just made opens in its card, where the rest of its fields are filled
function CreateCard({ onCreated }: { onCreated: (productId: number) => void }) {
  const { t } = useTranslation();
  const own = useOwnProducts();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [isNameMissing, setIsNameMissing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<ErrorText | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const ids = { name: useId(), code: useId() };

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    if (!name.trim()) {
      setIsNameMissing(true);
      nameField.current?.focus();
      return;
    }
    setIsPending(true);
    setError(null);
    setCreated(null);
    try {
      const product = await own.create({ name, code });
      setName("");
      setCode("");
      setCreated(product.name);
      onCreated(product.id);
    } catch (caught) {
      setError(ownProductErrorOf(caught));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>{t("own.newTitle")}</h2></CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
          <FieldGroup>
            <Field data-invalid={isNameMissing || undefined}>
              <FieldLabel htmlFor={ids.name}>{t("own.name")}</FieldLabel>
              <Input
                ref={nameField}
                id={ids.name}
                maxLength={MAX_NAME_CHARS}
                value={name}
                aria-invalid={isNameMissing || undefined}
                aria-describedby={isNameMissing ? `${ids.name}-error` : undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  setIsNameMissing(false);
                }}
              />
              {isNameMissing ? <FieldError id={`${ids.name}-error`}>{t("own.nameMissing")}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.code}>{t("own.code")}</FieldLabel>
              <Input
                id={ids.code}
                maxLength={MAX_CODE_CHARS}
                value={code}
                aria-describedby={`${ids.code}-hint`}
                onChange={(event) => setCode(event.target.value)}
              />
              <FieldDescription id={`${ids.code}-hint`}>{t("own.codeHint")}</FieldDescription>
            </Field>
          </FieldGroup>
          {error ? <ErrorNote error={error} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isPending} focusableWhenDisabled>{t("own.create")}</Button>
            <span role="status" className="text-sm text-muted-foreground">
              {created ? t("own.created", { name: created }) : ""}
            </span>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}


// One page of own products, read again whenever the address asks for another; the page shown stays until the next comes
function useAssortmentPage(query: OwnProductsQuery) {
  const key = JSON.stringify(query);
  const load = useCallback(
    (signal: AbortSignal) => fetchOwnProductsPage(JSON.parse(key) as OwnProductsQuery, signal).then((page) => ({ key, page })),
    [key],
  );
  const loaded = useLoad(load);
  return { ...loaded, isRefreshing: loaded.state.kind === "ok" && loaded.state.value.key !== key };
}

// The page's state in the address, and the moves in it, as the catalogue's (CatalogPage.tsx)
function useAssortmentAddress() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = useMemo(() => assortmentStateOf(params), [params]);
  const go = useCallback((next: AssortmentState, isReplace = false) => {
    const nextParams = assortmentParamsOf(next);
    setParams(nextParams, { replace: isReplace || nextParams.toString() === params.toString() });
  }, [params, setParams]);
  const listSearch = assortmentParamsOf({ ...state, productId: null }).toString();
  const hrefOf = useCallback((productId: number) => withProduct(listSearch, productId), [listSearch]);
  const closeProduct = () => {
    if (isFromList(location.state)) void navigate(-1);
    else go({ ...state, productId: null }, true);
  };
  return { state, go, hrefOf, closeProduct };
}

// The form as typed; the address holds what was applied, and a move in the history puts that back in the form
function useDraft(applied: AssortmentForm) {
  const appliedKey = JSON.stringify(applied);
  const [draft, setDraft] = useState(applied);
  const [draftFor, setDraftFor] = useState(appliedKey);
  if (draftFor !== appliedKey) {
    setDraftFor(appliedKey);
    setDraft(applied);
  }
  return [draft, setDraft] as const;
}

function OrderField({ state, go }: { state: AssortmentState; go: (next: AssortmentState) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Field className="w-auto min-w-56">
      <FieldLabel htmlFor={id}>{t("own.order")}</FieldLabel>
      <FormSelect<OwnProductOrder>
        id={id}
        items={OWN_PRODUCT_ORDERS.map((order) => ({ value: order, label: t(`own.orders.${order}`) }))}
        value={state.order}
        onValueChange={(order) => go({ ...state, order, page: 1 })}
      />
    </Field>
  );
}

// «Наш склад» (stage 9, owner's decision 2026-12-02): our own products as cards, filtered, a page of 48 at a time, each
// one's card in a side panel with its fields, its linked models and the competitors to link; a new one made beside the
// filters. The filters, the order, the page and the card open live in the address.
export function OwnProductsPage() {
  const { t } = useTranslation();
  const { state, go, hrefOf, closeProduct } = useAssortmentAddress();
  const [draft, setDraft] = useDraft(state.form);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const filtersId = useId();
  const list = useRef<HTMLElement>(null);
  const options = useLoad(fetchSearchOptions);
  const groups = options.state.kind === "ok" ? options.state.value.sharedCategories : null;
  const assortment = useAssortmentPage(useMemo(() => assortmentQueryOf(state), [state]));
  const heading = usePageHeading(assortment.state.kind !== "loading");
  const { refresh } = assortment;
  const refreshList = useCallback(() => void refresh(), [refresh]);
  const shown = assortment.state.kind === "ok" && !assortment.isRefreshing ? assortment.state.value.page : null;
  const lastPage = shown ? Math.max(1, Math.ceil(shown.total / shown.pageSize)) : 1;
  const isPastEnd = Boolean(shown && !shown.items.length && shown.total > 0);
  useEffect(() => {
    if (isPastEnd && state.page > lastPage) go({ ...state, page: lastPage }, true);
  }, [isPastEnd, lastPage, state, go]);

  // After «Показати», a reset or another page the focus and the view go to the list; on a phone the filters fold first
  const showList = () => {
    flushSync(() => setIsFiltersOpen(false));
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  };
  const resetFilters = () => {
    setDraft(EMPTY_ASSORTMENT_FORM);
    go({ ...state, form: EMPTY_ASSORTMENT_FORM, page: 1, productId: null });
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("own.title")} description={t("own.description")} headingRef={heading} />
      <div className="grid gap-6 @4xl:grid-cols-3">
        <div className="space-y-6">
          <Button
            variant="outline"
            className="w-full @4xl:hidden"
            aria-expanded={isFiltersOpen}
            aria-controls={filtersId}
            onClick={() => setIsFiltersOpen((isOpen) => !isOpen)}
          >
            <ACTION_ICONS.filter aria-hidden />
            {t("own.filters")}
          </Button>
          <div id={filtersId} className={isFiltersOpen ? "space-y-3" : "hidden space-y-3 @4xl:block"}>
            {options.state.kind === "loading" ? <p className="text-sm text-muted-foreground">{t("options.loading")}</p> : null}
            {options.state.kind === "error" ? (
              <ErrorNote error={errorTextFor(options.state.error, searchErrorText)}>
                <Button variant="outline" size="sm" className="relative touch-target" onClick={options.reload}>{t("common.retry")}</Button>
              </ErrorNote>
            ) : null}
            <AssortmentFilters
              groups={groups}
              value={draft}
              onChange={setDraft}
              onApply={() => {
                go({ ...state, form: draft, page: 1, productId: null });
                showList();
              }}
              onReset={resetFilters}
            />
          </div>
          <CreateCard onCreated={(productId) => {
            refreshList();
            go({ ...state, productId });
          }} />
        </div>
        <section
          ref={list}
          tabIndex={-1}
          className="min-w-0 scroll-mt-4 space-y-4 outline-none @4xl:col-span-2"
          aria-label={t("own.listLabel")}
        >
          <OrderField state={state} go={go} />
          <AssortmentResults
            state={assortment.state}
            isRefreshing={assortment.isRefreshing}
            isFiltered={hasAssortmentFilters(state.form)}
            onResetFilters={() => {
              resetFilters();
              showList();
            }}
            onRetry={assortment.reload}
            groups={groups}
            onPageChange={(page) => {
              go({ ...state, page }, isPastEnd);
              if (!isPastEnd) showList();
            }}
            hrefOf={hrefOf}
          />
        </section>
      </div>
      <ProductSheet productId={state.productId} groups={groups} onClose={closeProduct} onListChanged={refreshList}
        fallbackFocus={list} />
    </div>
  );
}
