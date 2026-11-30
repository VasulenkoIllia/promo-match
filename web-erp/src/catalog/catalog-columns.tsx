import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { DataTableColumn } from "@/lib/data-table-core";
import type { CatalogItem } from "@/core/catalog-api";
import { formatNumber, text } from "@/core/text";
import { ItemBadges, itemPriceText, textLang } from "./CatalogItemCard";
import { FROM_LIST } from "./model-link";

// The catalogue as a table: the same fields as its cards, the model's name opening its card. In a narrow table the
// name, the code, the stock and the price stay in the row and the rest goes under it. The order is the page's own
// select, so the headers do not sort.
export function useCatalogColumns(hrefOf: (modelId: number) => string): DataTableColumn<CatalogItem>[] {
  const { t } = useTranslation();
  return useMemo(() => [
    {
      id: "name", header: t("catalog.columns.name"), card: "title", minWidth: 14, grow: 2,
      cell: (item) => (
        <Link to={hrefOf(item.modelId)} state={FROM_LIST} className="text-primary underline-offset-4 hover:underline">
          {item.name ?? text.results.noName}
        </Link>
      ),
    },
    { id: "code", header: t("catalog.columns.code"), card: "subtitle", cell: (item) => item.code },
    { id: "supplier", header: t("catalog.columns.supplier"), overflow: "wrap", cell: (item) => item.source.name },
    {
      id: "category", header: t("catalog.columns.category"), minWidth: 12, overflow: "wrap",
      cell: (item) => <span lang={textLang(item.source)}>{item.category.join(" > ")}</span>,
    },
    { id: "variants", header: t("catalog.columns.variants"), align: "end", overflow: "wrap", cell: (item) => formatNumber(item.variants) },
    {
      id: "stock", header: t("catalog.columns.stock"), align: "end",
      cell: (item) => (item.stock === null ? text.results.unknown : formatNumber(item.stock)),
    },
    {
      id: "price", header: t("catalog.columns.price"), align: "end", minWidth: 12,
      cell: (item) => itemPriceText(item, (price) => price),
    },
    { id: "offers", header: t("catalog.columns.offers"), card: "badge", overflow: "wrap", cell: (item) => <ItemBadges item={item} /> },
  ], [t, hrefOf]);
}
