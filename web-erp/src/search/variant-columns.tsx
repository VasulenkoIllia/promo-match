// The columns of a model's variants, one list for both tables on the kit's ProductVariants: the search card's side panel
// (ResultCard.tsx) and the catalogue card's (src/catalog/ModelSheet.tsx)
import type { VariantColumn } from "@/components/erp/product-grid";
import type { ResultVariant } from "@/core/api";
import { regularPriceOf, variantLadder } from "@/core/quantity-price";
import { arrivalText, offerName, priceText } from "@/core/text";
import type { Words } from "@/core/words";
import { PriceWithOnline } from "@/catalog/OnlinePriceLine";
import { VariantLadder } from "./PriceLadder";

// Sizes, arrivals, steps, regular prices and the supplier's offers are often empty for a whole model (mugs, pens): a
// column empty in every row is left out, as the kit's table of variants does. With the search's run size the price is
// the run size's (core/quantity-price.ts) and says only a supplier's minimum above it, and its step is in bold. The
// steps wrap in their cell, two or three a line, rather than stretch the table.
export function variantColumns(words: Words, quantity?: number): VariantColumn<ResultVariant>[] {
  const { t, format } = words;
  return [
    { id: "sku", header: t("results.table.sku"), value: (variant) => variant.sku, keep: true },
    { id: "color", header: t("results.table.color"), value: (variant) => variant.color ?? "", keep: true },
    { id: "size", header: t("results.table.size"), value: (variant) => variant.size ?? "" },
    {
      id: "stock", header: t("results.table.stock"), numeric: true, keep: true,
      value: (variant) => (variant.inStock === null ? t("results.unknown") : format.number(variant.inStock)),
    },
    {
      id: "arrival", header: t("results.table.arrival"),
      value: (variant) => (variant.nextArrival ? arrivalText(words, variant.nextArrival.date, variant.nextArrival.quantity) : ""),
    },
    {
      id: "price", header: t("results.table.price"), numeric: true, keep: true,
      value: (variant) => (variant.price
        ? <PriceWithOnline price={variant.price}>{priceText(words, variant.price, quantity)}</PriceWithOnline> : ""),
    },
    {
      id: "regular", header: t("results.table.regular"), numeric: true,
      value: (variant) => {
        const regular = regularPriceOf(variant);
        return regular ? priceText(words, regular) : "";
      },
    },
    { id: "offer", header: t("results.table.offer"), value: (variant) => (variant.offer ? offerName(words, variant.offer) : "") },
    // The widest last: in the narrow side panel it scrolls in, the price and the offer stay in sight
    {
      id: "steps", header: t("results.table.steps"),
      value: (variant) => (variantLadder(variant, quantity) ? <VariantLadder variant={variant} quantity={quantity} /> : ""),
    },
  ];
}

