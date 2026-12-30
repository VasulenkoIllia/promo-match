import { useMemo, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { remPx, useElementSize } from "@/hooks/use-element-size";
import { competitorColumns, offersOf } from "@/core/comparison-query";
import { piecesText } from "@/core/comparison-text";
import type { ComparisonRow, ComparisonTable } from "@/core/comparisons-api";
import { useWords } from "@/core/words";
import { NotFound, OffersCell, ProductCell, PurchaseCell } from "./PriceCells";
import type { AskedPrice } from "./PrintPrice";

// Narrower than this, a product is a card with its prices one under another, as the kit's own tables do
const CARDS_BELOW_REM = 40;
// The product stays in sight while the competitors scroll sideways
const FIRST_COLUMN = "sticky left-0 z-10 w-64 min-w-64 bg-background whitespace-normal";
const CELL = "min-w-40 py-2 align-top whitespace-normal";

type Columns = ReturnType<typeof competitorColumns>["shown"];

interface PricesProps {
  table: ComparisonTable;
  // One of the table's quantities
  quantity: number;
  // The comparison's address with this product's card open
  hrefOf: (modelId: number) => string;
  // Some change is being saved: no product is removed meanwhile
  isBusy: boolean;
  onRemove: (row: ComparisonRow) => void;
}

interface RowsProps extends Omit<PricesProps, "table" | "quantity"> {
  rows: ComparisonRow[];
  columns: Columns;
  // The competitors that sell none of the products
  without: Columns;
  asked: AskedPrice;
}

// Beside prices with printing the purchase price, which never holds one, says so
const purchaseKey = ({ printing }: AskedPrice) => (printing === "none" ? "comparisons.purchase" : "comparisons.purchaseUnprinted");

function PricesTable({ rows, columns, without, asked, hrefOf, isBusy, onRemove, label }: RowsProps & { label: string }) {
  const { t } = useWords();
  return (
    <Table label={label} aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className={FIRST_COLUMN}>{t("comparisons.product")}</TableHead>
          <TableHead scope="col">{t(purchaseKey(asked))}</TableHead>
          {columns.map(({ code, name }) => <TableHead key={code} scope="col">{name}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.modelId}>
            <TableHead scope="row" className={`${FIRST_COLUMN} py-2 align-top`}>
              <ProductCell row={row} without={without} hrefOf={hrefOf} isBusy={isBusy} onRemove={onRemove} />
            </TableHead>
            <TableCell className={CELL}><PurchaseCell row={row} index={asked.index} hrefOf={hrefOf} /></TableCell>
            {columns.map((competitor) => (
              <TableCell key={competitor.code} className={CELL}>
                <OffersCell row={row} competitor={competitor} asked={asked} hrefOf={hrefOf} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PricesCards({ rows, columns, without, asked, hrefOf, isBusy, onRemove, label }: RowsProps & { label: string }) {
  const { t } = useWords();
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((row) => {
        const missing = [...columns, ...without].filter(({ code }) => !offersOf(row, code).length);
        return (
          <li key={row.modelId}>
            <Card>
              <CardContent className="space-y-3 text-sm">
                <ProductCell row={row} without={[]} hrefOf={hrefOf} isBusy={isBusy} onRemove={onRemove} />
                <dl className="divide-y *:space-y-1 *:py-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">{t(purchaseKey(asked))}</dt>
                    <dd><PurchaseCell row={row} index={asked.index} hrefOf={hrefOf} /></dd>
                  </div>
                  {columns.filter((column) => !missing.includes(column)).map((competitor) => (
                    <div key={competitor.code}>
                      <dt className="text-xs text-muted-foreground">{competitor.name}</dt>
                      <dd><OffersCell row={row} competitor={competitor} asked={asked} hrefOf={hrefOf} /></dd>
                    </div>
                  ))}
                  {missing.length ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t("comparisons.notFound")}</dt>
                      <dd>
                        <p>{missing.map(({ name }) => name).join(", ")}</p>
                        <NotFound row={row} competitors={missing} hrefOf={hrefOf} />
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </CardContent>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

// The comparison's products down, our purchase price and the competitors across; on a phone a card for each product
export function ComparisonPrices({ table, quantity, ...rest }: PricesProps) {
  const words = useWords();
  const { t } = words;
  const box = useRef<HTMLDivElement>(null);
  const width = useElementSize(box, "width");
  const { shown, without } = useMemo(() => competitorColumns(table), [table]);
  const pieces = piecesText(words, quantity);
  const { printing } = table;
  const rows: RowsProps & { label: string } = {
    ...rest, rows: table.rows, columns: shown, without, asked: { quantity, index: table.quantities.indexOf(quantity), printing },
    label: t("comparisons.tableLabel", { pieces, printing: t(`comparisons.printings.${printing}`) }),
  };
  return (
    <div ref={box} className="space-y-3">
      {/* Drawn once its width is known, so a phone does not draw the table first */}
      {width === null ? null : width < CARDS_BELOW_REM * remPx() ? <PricesCards {...rows} /> : <PricesTable {...rows} />}
      <div className="max-w-prose space-y-1 text-sm text-muted-foreground">
        {without.length ? <p>{t("comparisons.without", { names: without.map(({ name }) => name).join(", ") })}</p> : null}
        <p>{t(printing === "none" ? "comparisons.priceHint" : "comparisons.printHint", { pieces })}</p>
      </div>
    </div>
  );
}
