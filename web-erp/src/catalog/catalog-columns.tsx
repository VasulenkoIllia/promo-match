import { useMemo } from "react";
import { Link } from "react-router";
import type { DataTableColumn } from "@/lib/data-table-core";
import type { SourceScope } from "@/core/api";
import type { CatalogItem } from "@/core/catalog-api";
import { useWords } from "@/core/words";
import { CompetitorBadge, ItemBadges, itemPriceText } from "./CatalogItemCard";
import { FROM_LIST } from "./model-link";
import { PriceWithOnline } from "./OnlinePriceLine";

// The catalogue as a table: the same fields as its cards, the model's name opening its card. In a narrow table the
// name, the code, the stock and the price stay in the row and the rest goes under it. The order is the page's own
// select, so the headers do not sort. The source's column is named by whose products the page shows; over both kinds at
// once the competitor's mark stands beside its name.
export function useCatalogColumns(scope: SourceScope, hrefOf: (modelId: number) => string): DataTableColumn<CatalogItem>[] {
  const words = useWords();
  const { t, format } = words;
  return useMemo(() => [
    {
      id: "name", header: t("catalog.columns.name"), card: "title", minWidth: 14, grow: 2,
      cell: (item) => (
        <Link to={hrefOf(item.modelId)} state={FROM_LIST} className="text-primary underline-offset-4 hover:underline">
          {item.name ?? t("results.noName")}
        </Link>
      ),
    },
    { id: "code", header: t("catalog.columns.code"), card: "subtitle", cell: (item) => item.code },
    {
      id: "source", header: t(`catalog.columns.sourceOf.${scope}`), overflow: "wrap",
      cell: (item) => (scope === "all" && item.source.kind === "competitor"
        ? <span className="inline-flex flex-wrap items-center gap-1">{item.source.name}<CompetitorBadge /></span> : item.source.name),
    },
    {
      id: "category", header: t("catalog.columns.category"), minWidth: 12, overflow: "wrap",
      cell: (item) => <span lang={item.categoryLanguage}>{item.category.join(" > ")}</span>,
    },
    { id: "variants", header: t("catalog.columns.variants"), align: "end", overflow: "wrap", cell: (item) => format.number(item.variants) },
    {
      id: "stock", header: t("catalog.columns.stock"), align: "end",
      cell: (item) => (item.stock === null ? t("results.unknown") : format.number(item.stock)),
    },
    {
      id: "price", header: t("catalog.columns.price"), align: "end", minWidth: 12,
      cell: (item) => <PriceWithOnline price={item.price}>{itemPriceText(words, item, (price) => price)}</PriceWithOnline>,
    },
    { id: "offers", header: t("catalog.columns.offers"), card: "badge", overflow: "wrap", cell: (item) => <ItemBadges item={item} isKindShown={false} /> },
  ], [words, t, format, scope, hrefOf]);
}
