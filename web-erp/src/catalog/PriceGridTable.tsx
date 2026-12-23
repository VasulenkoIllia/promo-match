import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CollectedPrices, PriceTableCell } from "@/core/prices-api";
import { quantityText, reasonText, siteAmountText } from "@/core/prices-text";
import { useWords } from "@/core/words";

// The kind of printing stays in sight while the quantities scroll sideways, on a phone above all
const FIRST_COLUMN = "sticky left-0 z-10 bg-popover whitespace-normal";

function PriceCell({ cell, currency }: { cell: PriceTableCell | null; currency: string }) {
  const words = useWords();
  if (cell === null) return <TableCell />;
  if ("reason" in cell) {
    return (
      <TableCell className="min-w-24 text-right text-xs whitespace-normal text-muted-foreground">{reasonText(words, cell.reason)}</TableCell>
    );
  }
  return (
    <TableCell className="text-right tabular-nums">
      <p className="font-medium">{siteAmountText(words, cell.unitPrice, currency)}</p>
      <p className="text-xs text-muted-foreground">{siteAmountText(words, cell.total, currency)}</p>
    </TableCell>
  );
}

// The site's prices as of one moment: the kinds of printing down, the quantities across. The names are the site's own
// German words, as every text of a product (owner's decision 2026-12-08)
export function PriceGridTable({ prices, name }: { prices: CollectedPrices; name: string }) {
  const words = useWords();
  const { t } = words;
  const { table, currency } = prices;
  return (
    <Table label={t("catalog.prices.tableLabel", { name })}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className={FIRST_COLUMN}>{t("catalog.prices.print")}</TableHead>
          {table.quantities.map((quantity) => (
            <TableHead key={quantity} scope="col" className="text-right tabular-nums">{quantityText(words, quantity)}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.rows.map(({ labels: [kind, ...places], repeat, cells }) => (
          <TableRow key={JSON.stringify([kind, ...places, repeat])}>
            <TableHead scope="row" className={`${FIRST_COLUMN} min-w-36 py-1`}>
              <span lang="de">{kind}</span>
              {places.length || repeat > 1 ? (
                <span className="block text-xs font-normal text-muted-foreground">
                  <span lang="de">{places.join(", ")}</span>
                  {repeat > 1 ? ` (${t("catalog.prices.repeat", { number: repeat })})` : null}
                </span>
              ) : null}
            </TableHead>
            {cells.map((cell, index) => <PriceCell key={table.quantities[index]} cell={cell} currency={currency} />)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
