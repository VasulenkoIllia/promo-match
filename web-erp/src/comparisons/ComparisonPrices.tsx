import { type ReactNode, useId, useMemo, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { remPx, useElementSize } from "@/hooks/use-element-size";
import { competitorColumns, isTakenOff, offersOf } from "@/core/comparison-query";
import { piecesText } from "@/core/comparison-text";
import type { ComparisonRow, ComparisonTable } from "@/core/comparisons-api";
import { useWords } from "@/core/words";
import { offerPlaces } from "@/core/place-rows";
import { MorePlaces, PlaceCell, PlaceSize, PlacesNote, type PlacesView, usePlaces } from "./PlacePrices";
import { OffersCell, ProductCell, PurchaseCell, type RowActions } from "./PriceCells";
import type { AskedPrice } from "./PrintPrice";

// Narrower than this, a product is a card with its prices one under another, as the kit's own tables do
const CARDS_BELOW_REM = 40;
// The product stays in sight while the competitors scroll sideways
const FIRST_COLUMN = "sticky left-0 z-10 w-64 min-w-64 bg-background whitespace-normal";
const CELL = "min-w-40 py-2 align-top whitespace-normal";
// Beside the product, so a price of a far competitor keeps its place in sight
const PLACE_COLUMN = "sticky left-64 z-10 w-28 min-w-28 bg-background whitespace-normal";
const PLACE_CELL = `${PLACE_COLUMN} py-2 align-top font-medium`;

type Columns = ReturnType<typeof competitorColumns>["shown"];

interface PricesProps {
  table: ComparisonTable;
  // One of the table's quantities
  quantity: number;
  actions: RowActions;
}

interface RowsProps extends Pick<PricesProps, "actions"> {
  rows: ComparisonRow[];
  columns: Columns;
  asked: AskedPrice;
}

// Beside prices with printing the purchase price, which never holds one, says so
const purchaseKey = ({ printing }: AskedPrice) => (printing === "none" ? "comparisons.purchase" : "comparisons.purchaseUnprinted");

interface RowProps extends Pick<RowsProps, "columns" | "asked" | "actions"> {
  row: ComparisonRow;
}

function ProductRow({ row, columns, asked, actions }: RowProps) {
  return (
    <TableRow>
      <TableHead scope="row" className={`${FIRST_COLUMN} py-2 align-top`}><ProductCell row={row} {...actions} /></TableHead>
      <TableCell className={CELL}><PurchaseCell row={row} index={asked.index} hrefOf={actions.hrefOf} /></TableCell>
      {columns.map((competitor) => (
        <TableCell key={competitor.code} className={CELL}>
          <OffersCell row={row} competitor={competitor} asked={asked} {...actions} />
        </TableCell>
      ))}
    </TableRow>
  );
}

// Whether one of the competitor's pages has prices by place; the rest say in one cell why they have none
const hasPlaces = (row: ComparisonRow, code: string, { index }: AskedPrice) =>
  offersOf(row, code).some((offer) => offerPlaces(offer.prices[index]) !== null);

// With a printing chosen a product has a row for each place of it, and a last one with the pages themselves. idOf: of a
// column's heading
function PlacesRows({ row, columns, asked, actions, idOf }: RowProps & { idOf: (code: string) => string }) {
  const productId = useId();
  const places = usePlaces(row, asked.index);
  const lines = places.rows.length + 1;
  const isByPlace = new Map(columns.map(({ code }) => [code, hasPlaces(row, code, asked)]));
  const byPlace = columns.filter(({ code }) => isByPlace.get(code));
  // What spans every row of the product, in the first of them: a cell for each column, to keep their order
  const first = (cellOf: (competitor: Columns[number]) => ReactNode, place: ReactNode) => (
    <>
      <TableHead id={productId} scope="rowgroup" rowSpan={lines} className={`${FIRST_COLUMN} py-2 align-top`}><ProductCell row={row} {...actions} /></TableHead>
      <TableCell rowSpan={lines} className={CELL}><PurchaseCell row={row} index={asked.index} hrefOf={actions.hrefOf} /></TableCell>
      {place}
      {columns.map((competitor) => (isByPlace.get(competitor.code) ? cellOf(competitor) : (
        // Or it would be read out as of the places whose rows it spans
        <TableCell key={competitor.code} rowSpan={lines} headers={`${productId} ${idOf(competitor.code)}`} className={CELL}>
          <OffersCell row={row} competitor={competitor} asked={asked} {...actions} />
        </TableCell>
      )))}
    </>
  );
  const last = (competitor: Columns[number]) => (
    <TableCell key={competitor.code} className={CELL}>
      <OffersCell row={row} competitor={competitor} asked={asked} Price={PlacesNote} {...actions} />
    </TableCell>
  );
  const more = (
    <TableCell className={PLACE_CELL}><MorePlaces view={places} name={row.item.name ?? row.item.code} /></TableCell>
  );
  return (
    <>
      {places.rows.map((place, line) => {
        const cellOf = (competitor: Columns[number]) => (
          <TableCell key={competitor.code} className={CELL}>
            <PlaceCell row={place} offers={offersOf(row, competitor.code)} asked={asked} />
          </TableCell>
        );
        const size = <TableHead scope="row" className={PLACE_CELL}><PlaceSize row={place} /></TableHead>;
        return <TableRow key={place.id}>{line ? <>{size}{byPlace.map(cellOf)}</> : first(cellOf, size)}</TableRow>;
      })}
      <TableRow key="pages" className="has-aria-expanded:bg-transparent">{places.rows.length ? <>{more}{byPlace.map(last)}</> : first(last, more)}</TableRow>
    </>
  );
}

function PricesTable({ rows, columns, asked, actions, label }: RowsProps & { label: string }) {
  const { t } = useWords();
  const isPrinted = asked.printing !== "none";
  const id = useId();
  const idOf = (code: string) => `${id}${code}`;
  return (
    <Table label={label} aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className={FIRST_COLUMN}>{t("comparisons.product")}</TableHead>
          <TableHead scope="col">{t(purchaseKey(asked))}</TableHead>
          {isPrinted ? <TableHead scope="col" className={PLACE_COLUMN}>{t("comparisons.places.column")}</TableHead> : null}
          {columns.map(({ code, name }) => <TableHead key={code} id={idOf(code)} scope="col">{name}</TableHead>)}
        </TableRow>
      </TableHeader>
      {isPrinted ? rows.map((row) => (
        <TableBody key={row.modelId} className="border-b last:border-0"><PlacesRows row={row} {...{ columns, asked, actions, idOf }} /></TableBody>
      )) : <TableBody>{rows.map((row) => <ProductRow key={row.modelId} row={row} {...{ columns, asked, actions }} />)}</TableBody>}
    </Table>
  );
}

function PlacesOfCard({ row, columns, asked, places }: Omit<RowProps, "actions"> & { places: PlacesView }) {
  return (
    <>
      {places.rows.map((place) => (
        <div key={place.id}>
          <dt className="font-medium"><PlaceSize row={place} /></dt>
          <dd>
            <dl className="space-y-2 border-l pl-3">
              {columns.filter(({ code }) => offersOf(row, code).some((offer) => place.prices.has(offer.modelId))).map(({ code, name }) => (
                <div key={code}>
                  <dt className="text-xs text-muted-foreground">{name}</dt>
                  <dd><PlaceCell row={place} offers={offersOf(row, code)} asked={asked} /></dd>
                </div>
              ))}
            </dl>
          </dd>
        </div>
      ))}
    </>
  );
}

function ProductCard({ row, columns, asked, actions }: RowProps) {
  const { t } = useWords();
  const places = usePlaces(row, asked.index);
  // One taken off here stands apart: it is known to sell the product
  const missing = columns.filter(({ code }) => !offersOf(row, code).length && !isTakenOff(row, code));
  return (
    <li>
      <Card>
        <CardContent className="space-y-3 text-sm">
          <ProductCell row={row} {...actions} />
          <dl className="divide-y *:space-y-1 *:py-2">
            <div>
              <dt className="text-xs text-muted-foreground">{t(purchaseKey(asked))}</dt>
              <dd><PurchaseCell row={row} index={asked.index} hrefOf={actions.hrefOf} /></dd>
            </div>
            <PlacesOfCard row={row} columns={columns} asked={asked} places={places} />
            {places.folded ? <div><dt className="sr-only">{t("comparisons.places.column")}</dt><dd><MorePlaces view={places} name={row.item.name ?? row.item.code} /></dd></div> : null}
            {columns.filter((column) => !missing.includes(column)).map((competitor) => (
              <div key={competitor.code}>
                <dt className="text-xs text-muted-foreground">{competitor.name}</dt>
                <dd><OffersCell row={row} competitor={competitor} asked={asked} Price={PlacesNote} {...actions} /></dd>
              </div>
            ))}
            {missing.length ? (
              <div>
                <dt className="text-xs text-muted-foreground">{t(row.isPaired ? "comparisons.notFound" : "comparisons.beside.notAdded")}</dt>
                <dd>{missing.map(({ name }) => name).join(", ")}</dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>
    </li>
  );
}

function PricesCards({ rows, columns, asked, actions, label }: RowsProps & { label: string }) {
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((row) => <ProductCard key={row.modelId} row={row} {...{ columns, asked, actions }} />)}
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
    ...rest, rows: table.rows, columns: shown, asked: { quantity, index: table.quantities.indexOf(quantity), printing },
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
