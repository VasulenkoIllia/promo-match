// The columns of a model's variants, one list for both tables on the kit's ProductVariants: the search card's side panel
// (ResultCard.tsx) and the catalogue card's (src/catalog/ModelSheet.tsx)
import type { VariantColumn } from "@/components/erp/product-grid";
import type { ResultVariant } from "@/core/api";
import { formatNumber, priceText, text } from "@/core/text";

const table = text.results.table;

// Sizes, arrivals and the supplier's offers are often empty for a whole model (mugs, pens): a column empty in every row
// is left out, as the kit's table of variants does. With the search's run size the price is the run size's
// (core/quantity-price.ts) and says only a supplier's minimum above it.
export function variantColumns(quantity?: number): VariantColumn<ResultVariant>[] {
  return [
    { id: "sku", header: table.sku, value: (variant) => variant.sku, keep: true },
    { id: "color", header: table.color, value: (variant) => variant.color ?? "", keep: true },
    { id: "size", header: table.size, value: (variant) => variant.size ?? "" },
    {
      id: "stock", header: table.stock, numeric: true, keep: true,
      value: (variant) => (variant.inStock === null ? text.results.unknown : formatNumber(variant.inStock)),
    },
    {
      id: "arrival", header: table.arrival,
      value: (variant) => (variant.nextArrival ? text.results.arrival(variant.nextArrival.date, variant.nextArrival.quantity) : ""),
    },
    {
      id: "price", header: table.price, numeric: true, keep: true,
      value: (variant) => (variant.price ? priceText(variant.price, quantity) : ""),
    },
    { id: "offer", header: table.offer, value: (variant) => (variant.offer ? text.results.offerName(variant.offer) : "") },
  ];
}

export const VARIANT_COLUMNS = variantColumns();
