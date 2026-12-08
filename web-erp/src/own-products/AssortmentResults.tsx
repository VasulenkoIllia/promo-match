import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { DataTablePager } from "@/components/erp/data-table-pager";
import { PageState } from "@/components/erp/page-state";
import { PhotoGallery } from "@/components/erp/photo-gallery";
import { ProductCard, ProductGrid } from "@/components/erp/product-grid";
import { StatusBadge } from "@/components/erp/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { MODULE_ICONS } from "@/lib/icons";
import type { SharedGroupOption } from "@/core/api";
import type { OwnCategory, OwnProductItem, OwnProductsPage } from "@/core/assortment-api";
import { type SharedCategoryEntry, sharedCategoryIndex } from "@/core/format";
import { errorTextFor, ownProductErrorText } from "@/core/text";
import { useFormat } from "@/lib/format";
import { useLanguage } from "@/lib/i18n";
import { ErrorNote } from "@/app/ErrorNote";
import type { LoadState } from "@/app/use-load";
import { galleryPhoto } from "@/catalog/CatalogItemCard";
import { FROM_LIST } from "@/catalog/model-link";

// An own product's shared category with its group, named in the interface's language from the shared list (index), by
// code: a category's code starts with its group's (src/categories/codes.ts). The server's Ukrainian names stand in while
// the list is read.
export function categoryText(category: OwnCategory | null, index: Map<string, SharedCategoryEntry> | null): string | null {
  if (!category) return null;
  const name = index?.get(category.code)?.name ?? category.name;
  if (category.groupName === null) return name;
  const groupName = index?.get(category.code.split(".")[0])?.name ?? category.groupName;
  return `${groupName} > ${name}`;
}

// The shared list by code in the interface's language, once the page has read it
export function useCategoryIndex(groups: SharedGroupOption[] | null): Map<string, SharedCategoryEntry> | null {
  const { language } = useLanguage();
  return useMemo(() => (groups ? sharedCategoryIndex(groups, language) : null), [groups, language]);
}

export function ArchivedBadge() {
  const { t } = useTranslation();
  return <StatusBadge status={{ id: "archived", label: t("own.archivedBadge"), tone: "neutral" }} />;
}

// One own product on the kit's card; memoized, as the grid asks
const OwnProductItemCard = memo(function OwnProductItemCard({ item, href, category }: {
  item: OwnProductItem;
  href: string;
  category: string | null;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const { suppliers, competitors } = item.links;
  return (
    <ProductCard
      title={item.name}
      headingLevel={2}
      photo={<PhotoGallery photos={item.cover ? [galleryPhoto(item.cover)] : []} name={item.name} surface="white" aspect="4/3" />}
      eyebrow={item.code ?? undefined}
      description={
        <>
          {category ? <p>{category}</p> : null}
          <p>
            {suppliers + competitors
              ? t("own.linkCounts", { suppliers: format.number(suppliers), competitors: format.number(competitors) })
              : t("own.noLinksShort")}
          </p>
        </>
      }
      badges={item.isArchived ? <ArchivedBadge /> : null}
      actions={
        <Link to={href} state={FROM_LIST} className={buttonVariants({ variant: "outline" })} aria-label={t("own.openOf", { name: item.name })}>
          {t("own.open")}
        </Link>
      }
    />
  );
});

const keyOf = (item: OwnProductItem) => item.id;

interface AssortmentResultsProps {
  state: LoadState<{ page: OwnProductsPage }>;
  isRefreshing: boolean;
  isFiltered: boolean;
  onResetFilters: () => void;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  hrefOf: (productId: number) => string;
  // The shared list, for the categories' names; null while it is read
  groups: SharedGroupOption[] | null;
}

// A page of own products as cards, with the catalogue's states: a page past the last is the page's to move back from
export function AssortmentResults(props: AssortmentResultsProps) {
  const { state, isRefreshing, isFiltered, onResetFilters, onRetry, onPageChange, hrefOf, groups } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const index = useCategoryIndex(groups);
  const renderItem = useCallback(
    (item: OwnProductItem) => <OwnProductItemCard item={item} href={hrefOf(item.id)} category={categoryText(item.category, index)} />,
    [hrefOf, index],
  );
  if (state.kind === "error") {
    return (
      <ErrorNote error={errorTextFor(state.error, ownProductErrorText)}>
        <Button variant="outline" size="sm" className="relative touch-target" onClick={onRetry}>{t("common.retry")}</Button>
      </ErrorNote>
    );
  }
  const page = state.kind === "ok" ? state.value.page : null;
  const lastPage = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;
  const isPastEnd = Boolean(page && !page.items.length && page.total > 0 && page.page > lastPage);
  const isGone = Boolean(page && !page.items.length && page.total > 0 && !isPastEnd);
  const isWaiting = state.kind === "loading" || isRefreshing || isPastEnd;
  const pagination = page ? { page: page.page, perPage: page.pageSize, total: page.total, onPageChange } : undefined;
  return (
    <div className="space-y-4">
      <p role="status" className="text-sm text-muted-foreground">
        {page && !isWaiting ? t("own.count", { count: page.total, formatted: format.number(page.total) }) : ""}
      </p>
      {page && !isWaiting && page.total === 0 ? (
        isFiltered
          ? <PageState kind="no-results" title={t("own.nothing")} description={t("own.nothingHint")} onReset={onResetFilters} />
          : <PageState kind="empty" icon={MODULE_ICONS.F1} title={t("own.empty")} description={t("own.emptyHint")} />
      ) : !isWaiting && isGone ? (
        <PageState
          kind="empty"
          compact
          title={t("own.pageGone")}
          description={t("own.pageGoneHint")}
          action={<Button variant="outline" onClick={onRetry}>{t("common.retry")}</Button>}
        />
      ) : (
        <ProductGrid items={page?.items ?? []} getKey={keyOf} renderItem={renderItem} label={t("own.listLabel")} loading={isWaiting} />
      )}
      {pagination && page && !isWaiting && page.total > 0
        ? <DataTablePager pagination={pagination} label={t("own.listLabel")} shown={page.items.length} />
        : null}
    </div>
  );
}
