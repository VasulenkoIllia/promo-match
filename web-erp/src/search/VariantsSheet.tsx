// erp-ui: candidate for registry. The kit's ProductVariants opens its table inside the card and the grid gives the card
// two columns, so a row of cards grows uneven (owner's choice 2026-11-29): here the table opens in the kit's side sheet
// and the cards keep one size
import { type ReactNode, useState } from "react";
import { useLocation } from "react-router";
import type { VariantColumn } from "@/components/erp/product-grid";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LAYOUT_ICONS } from "@/lib/icons";
import { cn } from "@/lib/utils";
import type { ResultVariant, SearchResult } from "@/core/api";
import { formatNumber, priceText, text } from "@/core/text";

const table = text.results.table;
// Sizes, arrivals and the supplier's offers are often empty for a whole model (mugs, pens): a column empty in every row
// is left out, as the kit's table of variants does. The kit's column type, so the columns move into the kit as they are
const VARIANT_COLUMNS: VariantColumn<ResultVariant>[] = [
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

// As the kit tells an empty cell
const isEmptyValue = (value: ReactNode) => value === null || value === undefined || value === "" || value === false;

const TableIcon = LAYOUT_ICONS.table;

interface VariantsSheetProps {
  result: SearchResult;
  name: string;
  // The variants in short: «9 варіантів: BLACK, RED, ще 5»
  summary: string;
}

// The button on the card and the panel it opens; the table is drawn only while the panel is open (up to a hundred rows)
export function VariantsSheet({ result, name, summary }: VariantsSheetProps) {
  const label = text.results.variantsOf(name);
  // A modal panel does not stop the browser's Back: the address changed, the search hid under the other page and the
  // panel stayed over it. Any move to another page closes it, and coming back finds it closed
  const { pathname } = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [openPath, setOpenPath] = useState(pathname);
  if (openPath !== pathname) {
    setOpenPath(pathname);
    setIsOpen(false);
  }
  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger
        render={<Button variant="outline" className="h-auto min-h-control w-full justify-start py-1.5 text-left font-normal whitespace-normal" />}
      >
        <TableIcon aria-hidden />
        {summary}
      </SheetTrigger>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="pr-12">
          <SheetTitle>{name}</SheetTitle>
          <SheetDescription>{`${result.source.name} · ${result.code} · ${text.results.variants(result.variants.length)}`}</SheetDescription>
        </SheetHeader>
        {/* The panel's own scroll: a focusable region, so the keys scroll a long table too; pt keeps the table's focus ring */}
        <div role="region" aria-label={label} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-4 pt-0.5 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <VariantTable variants={result.variants} label={label} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function VariantTable({ variants, label }: { variants: ResultVariant[]; label: string }) {
  const shown = VARIANT_COLUMNS.filter((column) => column.keep || variants.some((variant) => !isEmptyValue(column.value(variant))));
  return (
    // label: the name of the kit's scroll region when the table is wider than a phone
    <Table label={label} aria-label={label}>
      <TableHeader>
        <TableRow>
          {shown.map((column) => (
            <TableHead key={column.id} className={cn(column.numeric && "text-right")}>{column.header}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {variants.map((variant) => (
          <TableRow key={variant.sku}>
            {shown.map((column) => (
              <TableCell key={column.id} className={cn(column.numeric && "text-right tabular-nums")}>{column.value(variant)}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
