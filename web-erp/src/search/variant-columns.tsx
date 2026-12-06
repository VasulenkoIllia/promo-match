// The columns of a model's variants, one list for both tables on the kit's ProductVariants: the search card's side panel
// (ResultCard.tsx) and the catalogue card's (src/catalog/ModelSheet.tsx)
import type { VariantColumn } from "@/components/erp/product-grid";
import type { ResultVariant } from "@/core/api";
import { regularPriceOf, variantLadder } from "@/core/quantity-price";
import { formatNumber, priceText, text } from "@/core/text";
import { PriceLadder } from "./PriceLadder";

const table = text.results.table;

// Sizes, arrivals, steps, regular prices and the supplier's offers are often empty for a whole model (mugs, pens): a
// column empty in every row is left out, as the kit's table of variants does. With the search's run size the price is
// the run size's (core/quantity-price.ts) and says only a supplier's minimum above it, and its step is in bold. The
// steps wrap in their cell, two or three a line, rather than stretch the table.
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
    {
      id: "regular", header: table.regular, numeric: true,
      value: (variant) => {
        const regular = regularPriceOf(variant);
        return regular ? priceText(regular) : "";
      },
    },
    { id: "offer", header: table.offer, value: (variant) => (variant.offer ? text.results.offerName(variant.offer) : "") },
    // The widest last: in the narrow side panel it scrolls in, the price and the offer stay in sight
    {
      id: "steps", header: table.steps,
      value: (variant) => {
        const ladder = variantLadder(variant, quantity);
        return ladder ? <PriceLadder {...ladder} className="block min-w-48 whitespace-normal" /> : "";
      },
    },
  ];
}

export const VARIANT_COLUMNS = variantColumns();
