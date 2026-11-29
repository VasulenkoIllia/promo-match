// The variants' table of a catalogue card (ModelSheet.tsx) on the kit's ProductVariants. The same columns as the search's
// table of variants (src/search/VariantsSheet.tsx): one list of them is a follow-up once that table is in git.
import type { VariantColumn } from "@/components/erp/product-grid";
import type { ResultVariant } from "@/core/api";
import { formatNumber, priceText, text } from "@/core/text";

const table = text.results.table;

// A column empty in every row (sizes of a mug, arrivals) is left out by the kit
export const VARIANT_COLUMNS: VariantColumn<ResultVariant>[] = [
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
  { id: "price", header: table.price, numeric: true, keep: true, value: (variant) => (variant.price ? priceText(variant.price) : "") },
  { id: "offer", header: table.offer, value: (variant) => (variant.offer ? text.results.offerName(variant.offer) : "") },
];
