import { memo, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { choiceText, type PriceRow, priceRows } from "@/core/price-rows";
import type { CollectedPrices, PriceTableCell } from "@/core/prices-api";
import { quantityText, reasonText, siteAmountText, unofferedNames } from "@/core/prices-text";
import { useWords } from "@/core/words";

// The row's choice stays in sight while the quantities scroll sideways, on a phone above all
const FIRST_COLUMN = "sticky left-0 z-10 bg-popover whitespace-normal";
// A usual product has up to some 30 rows, a print shop's over a thousand
const FIRST_ROWS = 40;
const MORE_ROWS = 100;

function PriceCell({ cell, currency }: { cell: PriceTableCell | null; currency: string }) {
  const words = useWords();
  if (cell === null) return <TableCell />;
  if ("reason" in cell) {
    return (
      <TableCell className="min-w-24 text-right text-xs whitespace-normal text-muted-foreground">{reasonText(words, cell.reason)}</TableCell>
    );
  }
  const { online } = cell;
  return (
    <TableCell className="text-right tabular-nums">
      <p className="font-medium">{siteAmountText(words, cell.unitPrice, currency)}</p>
      <p className="text-xs text-muted-foreground">{siteAmountText(words, cell.total, currency)}</p>
      {online ? (
        <>
          <p className="mt-1 text-xs">{words.t("catalog.prices.online", { price: siteAmountText(words, online.unitPrice, currency) })}</p>
          <p className="text-xs text-muted-foreground">{siteAmountText(words, online.total, currency)}</p>
        </>
      ) : null}
    </TableCell>
  );
}

function Row({ row, quantities, currency }: { row: PriceRow; quantities: number[]; currency: string }) {
  const words = useWords();
  const { t } = words;
  const { head, details, repeat, cells, reason } = row;
  return (
    <TableRow>
      <TableHead scope="row" className={`${FIRST_COLUMN} min-w-36 py-1`}>
        {head ? <span lang="de">{choiceText(head)}</span> : t("catalog.prices.product")}
        {details.length || repeat > 1 ? (
          <span className="block text-xs font-normal text-muted-foreground">
            <span lang="de">{details.map(choiceText).join(", ")}</span>
            {repeat > 1 ? ` (${t("catalog.prices.repeat", { number: repeat })})` : null}
          </span>
        ) : null}
      </TableHead>
      {reason === null ? cells.map((cell, index) => <PriceCell key={quantities[index]} cell={cell} currency={currency} />) : (
        <TableCell colSpan={quantities.length} className="text-xs text-muted-foreground">{reasonText(words, reason)}</TableCell>
      )}
    </TableRow>
  );
}

interface PriceGridTableProps {
  prices: CollectedPrices;
  name: string;
}

// The site's prices as of one moment: the site's choices down, the quantities across. The names are the site's own German
// words, as every text of a product (owner's decision 2026-12-08). memo: a print shop's table is thousands of cells,
// and the card is drawn anew with every step of a collection going on
export const PriceGridTable = memo(function PriceGridTable({ prices, name }: PriceGridTableProps) {
  const words = useWords();
  const { t, format } = words;
  const { table, currency } = prices;
  const { quantities } = table;
  const { shared, rows, unoffered } = useMemo(() => priceRows(table), [table]);
  const [shown, setShown] = useState(FIRST_ROWS);
  const isCut = rows.length > shown;
  const count = useRef<HTMLParagraphElement>(null);
  const { listed, more } = unofferedNames(words, unoffered);

  // The button goes away with the last rows: the focus stays by the table
  function showMore() {
    if (shown + MORE_ROWS >= rows.length) count.current?.focus();
    setShown(shown + MORE_ROWS);
  }

  return (
    <div className="space-y-2">
      {shared.length ? (
        <p>{t("catalog.prices.shared")} <span lang="de">{shared.map(choiceText).join("; ")}</span></p>
      ) : null}
      {rows.length ? (
        <Table label={t("catalog.prices.tableLabel", { name })}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className={FIRST_COLUMN}>{t("catalog.prices.option")}</TableHead>
              {quantities.map((quantity) => (
                <TableHead key={quantity} scope="col" className="text-right tabular-nums">{quantityText(words, quantity)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, shown).map((row) => <Row key={row.id} row={row} quantities={quantities} currency={currency} />)}
          </TableBody>
        </Table>
      ) : null}
      {rows.length > FIRST_ROWS ? (
        <div className="flex flex-wrap items-center gap-3">
          {isCut ? (
            <Button variant="outline" size="sm" className="relative touch-target" onClick={showMore}>{t("catalog.prices.moreRows")}</Button>
          ) : null}
          <p ref={count} tabIndex={-1} className="text-muted-foreground tabular-nums outline-none">
            {t("catalog.prices.rowsShown", { shown: format.number(Math.min(shown, rows.length)), total: format.number(rows.length) })}
          </p>
        </div>
      ) : null}
      {unoffered.length ? (
        <p className="text-muted-foreground">{t("catalog.prices.unoffered")} <span lang="de">{listed}</span>{more ? ` ${more}` : null}</p>
      ) : null}
    </div>
  );
});
