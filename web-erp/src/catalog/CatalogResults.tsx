import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/erp/data-table";
import { DataTablePager } from "@/components/erp/data-table-pager";
import { PageState } from "@/components/erp/page-state";
import { ProductGrid } from "@/components/erp/product-grid";
import { Button } from "@/components/ui/button";
import type { SourceScope } from "@/core/api";
import type { CatalogItem, CatalogPage } from "@/core/catalog-api";
import type { CatalogView } from "@/core/catalog-query";
import { catalogErrorText } from "@/core/catalog-text";
import { errorTextFor } from "@/core/text";
import { useFormat } from "@/lib/format";
import { ErrorNote } from "@/app/ErrorNote";
import type { LoadState } from "@/app/use-load";
import { useCatalogColumns } from "./catalog-columns";
import { CatalogItemCard } from "./CatalogItemCard";

// Of the module, so the grid's memo holds while the filters are typed
const keyOf = (item: CatalogItem) => item.modelId;

interface CatalogResultsProps {
  state: LoadState<{ page: CatalogPage }>;
  // A newer page is on its way: the cards give way to the grid's own loading, the table keeps its rows under its own
  isRefreshing: boolean;
  // Of the page shown, which on the way to another scope is still the last one's
  scope: SourceScope;
  view: CatalogView;
  isFiltered: boolean;
  onResetFilters: () => void;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  hrefOf: (modelId: number) => string;
}

// The catalogue's page as cards or a table: the same rows, pages and states either way. A page past the last one (an
// address typed by hand, a catalogue grown shorter) is the page's to move back from (CatalogPage.tsx)
export function CatalogResults(props: CatalogResultsProps) {
  const { state, isRefreshing, scope, view, isFiltered, onResetFilters, onRetry, onPageChange, hrefOf } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const columns = useCatalogColumns(scope, hrefOf);
  const renderItem = useCallback((item: CatalogItem) => <CatalogItemCard item={item} href={hrefOf(item.modelId)} />, [hrefOf]);
  if (state.kind === "error") {
    return (
      <ErrorNote error={errorTextFor(state.error, catalogErrorText)}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={onRetry}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const page = state.kind === "ok" ? state.value.page : null;
  const pagination = page ? { page: page.page, perPage: page.pageSize, total: page.total, onPageChange } : undefined;
  const empty = <PageState kind="empty" compact title={t("catalog.empty")} description={t("catalog.emptyHint")} />;
  if (view === "table") {
    return (
      <DataTable
        label={t("catalog.listLabel")}
        columns={columns}
        rows={page?.items}
        pagination={pagination}
        isPending={state.kind === "loading"}
        isRefreshing={isRefreshing}
        getRowId={(item) => String(item.modelId)}
        countLabel={(count, formatted) => t("catalog.count", { count, formatted })}
        isFiltered={isFiltered}
        onResetFilters={onResetFilters}
        empty={empty}
      />
    );
  }
  const lastPage = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;
  // A page past the last waits for the move to the last; an empty page short of it is a catalogue changed between the
  // count and the rows (the nightly import), said with a retry
  const isPastEnd = Boolean(page && !page.items.length && page.total > 0 && page.page > lastPage);
  const isGone = Boolean(page && !page.items.length && page.total > 0 && !isPastEnd);
  const isWaiting = state.kind === "loading" || isRefreshing || isPastEnd;
  return (
    <div className="space-y-4">
      {/* The count is said when it changes: a new filter's answer reaches a screen reader too */}
      <p role="status" className="text-sm text-muted-foreground">
        {page && !isWaiting ? t("catalog.count", { count: page.total, formatted: format.number(page.total) }) : ""}
      </p>
      {page && !isWaiting && page.total === 0 ? (
        isFiltered
          ? <PageState kind="no-results" title={t("catalog.nothing")} description={t("catalog.nothingHint")} onReset={onResetFilters} />
          : empty
      ) : !isWaiting && isGone ? (
        <PageState
          kind="empty"
          compact
          title={t("catalog.pageGone")}
          description={t("catalog.pageGoneHint")}
          action={<Button variant="outline" onClick={onRetry}>{t("common.retry")}</Button>}
        />
      ) : (
        <ProductGrid items={page?.items ?? []} getKey={keyOf} renderItem={renderItem} label={t("catalog.listLabel")} loading={isWaiting} />
      )}
      {pagination && page && !isWaiting && page.total > 0
        ? <DataTablePager pagination={pagination} label={t("catalog.listLabel")} shown={page.items.length} />
        : null}
    </div>
  );
}
