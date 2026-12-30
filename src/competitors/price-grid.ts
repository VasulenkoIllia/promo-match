// A competitor's price grid as the collection service gives it (a snapshot of kind price_grid, docs/integrations.md,
// «Збір цін на запит»): read by hand, as the rest of the service's answers (src/competitors/scraper-api.ts), and laid
// out as the card's table, the site's choices down and the quantities across. Pure. Prices stay decimals as text. Each
// site has axes of its own (the article, the colour, the paper, a surcharge each), so the table names every one of them.
// The names are a foreign site's: shown as text, never as markup, and their keys are never taken apart.
import { isRecord } from "../suppliers/normalize.js";
import { onlineRun } from "./online-discount.js";
import { isText, ScraperError } from "./scraper-api.js";

const DECIMAL = /^-?\d+(\.\d+)?$/;
// The screen formats the prices by it, and a browser takes no other
const CURRENCY_CODE = /^[A-Z]{3}$/;
// Most grids have up to some hundred cells. The largest are competitor-f's: at most 600 orders a collection, each with a
// cell for every option of its surcharges, 26 400 cells by the records of 2026-12-29; past this it is another thing
const MAX_CELLS = 30_000;

// More than one card can show: the same grid would come again, so it is not worth another read
export class GridTooLarge extends ScraperError {}

// What the site's word for a choice of printing says; each null where it does not tell, and on an axis of another kind
export interface PrintFacts {
  isUnprinted: boolean | null;
  // 0 without printing
  colors: number | null;
  isFullColor: boolean | null;
  // "pad_print", "engraving"; the service's list only grows
  method: string | null;
}

export interface GridVariant {
  key: string;
  label: string;
  print: PrintFacts;
  // The size of a place of printing in millimetres, in the site's order of the sides, one of a round one; null: the site
  // names none, and on an axis of another kind
  areaMm: number[] | null;
}

export interface GridAxis {
  key: string;
  // What it is a choice of (print_option, article, material); one of a newer service is shown by its label all the same
  type: string;
  // The axes of one printing share it (the front, the back); null: the axis is of the product itself
  group: string | null;
  label: string;
  variants: GridVariant[];
}

// Sums for the whole run; null: the site does not name the part
export interface CellPrice {
  unitPrice: string;
  total: string;
  goods: string | null;
  print: string | null;
  setup: string | null;
  // 0 where the site says it is free
  delivery: string | null;
  // The site's other lines, by its own names
  others: { label: string; total: string }[];
}

export interface GridCell {
  // Axis key -> variant key; an axis absent does not apply to the cell (no position without printing)
  variant: Record<string, string>;
  quantity: number;
  price: CellPrice | null;
  // Why it has no price; a reason this code does not know stays as it came
  reason: string | null;
}

export interface PriceGrid {
  currency: string;
  isVatIncluded: boolean;
  // The site names no setup, and one there is stands in the sum of the printing
  isSetupInPrint: boolean;
  scope: PriceGridScope;
  quantities: number[];
  axes: GridAxis[];
  cells: GridCell[];
}

// What the collection was asked for: a narrow one must not pass for the site's whole grid
export interface PriceGridScope {
  quantities: number[];
  isSiteQuantities: boolean;
  // The kinds of printing or positions it was held to; empty: all
  variants: string[];
}

interface RunPrice {
  unitPrice: string;
  total: string;
}

// online: the same run ordered online, of a competitor that gives a discount for it
export type PriceTableCell = (RunPrice & { online?: RunPrice }) | { reason: string };

export interface PriceTable {
  quantities: number[];
  // The site's choices, in its order
  axes: { type: string; label: string }[];
  rows: {
    // The site's name of the row's choice on each of the axes; null: the axis does not apply to it
    names: (string | null)[];
    // The names alone, for a page opened before the names came with their axes
    labels: string[];
    // Over 1 for a row whose names repeat an earlier one's: two techniques at one position
    repeat: number;
    // By quantity; null: the grid says nothing of it
    cells: (PriceTableCell | null)[];
  }[];
}

const isDecimal = (value: unknown): value is string => isText(value) && DECIMAL.test(value);
export const isQuantity = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

function fail(what: string): never {
  throw new ScraperError(`the price grid has ${what}`);
}

const flagOf = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

function printFacts(normalized: unknown): PrintFacts {
  const facts = isRecord(normalized) ? normalized : {};
  return {
    isUnprinted: flagOf(facts.is_unprinted),
    colors: Number.isInteger(facts.print_colors) ? facts.print_colors as number : null,
    isFullColor: flagOf(facts.is_full_color),
    method: isText(facts.method_family) ? facts.method_family : null,
  };
}

function areaOf(normalized: unknown): number[] | null {
  const sides = isRecord(normalized) ? normalized.area_mm : null;
  return Array.isArray(sides) && sides.length && sides.every((side) => typeof side === "number" && side > 0) ? sides as number[] : null;
}

// A part the site does not name is null, and one that is no sum stops the grid: its price would be shown without it
function partOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return isDecimal(value) ? value : fail("a part of a price that is not a decimal");
}

function cellPrice(price: Record<string, unknown>): CellPrice {
  if (!isDecimal(price.unit_price) || !isDecimal(price.total)) return fail("a price that is not decimals");
  const others = price.other_components ?? [];
  if (!Array.isArray(others)) return fail("other parts of a price that are not a list");
  return {
    unitPrice: price.unit_price, total: price.total,
    goods: partOf(price.item_total), print: partOf(price.print_total), setup: partOf(price.setup_total),
    delivery: partOf(price.shipping_total),
    others: others.map((other: unknown) => (isRecord(other) && isText(other.label) && isDecimal(other.total)
      ? { label: other.label, total: other.total } : fail("a part of a price without its label or sum"))),
  };
}

function gridAxis(value: unknown): GridAxis {
  if (!isRecord(value) || !isText(value.key) || !isText(value.label) || !Array.isArray(value.variants)) {
    return fail("an axis without its key, label or variants");
  }
  const variants = value.variants.map((variant: unknown) => {
    if (!isRecord(variant) || !isText(variant.key) || !isText(variant.label)) return fail("a variant without its key or label");
    return { key: variant.key, label: variant.label, print: printFacts(variant.normalized), areaMm: areaOf(variant.normalized) };
  });
  return {
    key: value.key, type: isText(value.type) ? value.type : value.key, group: isText(value.group) ? value.group : null,
    label: value.label, variants,
  };
}

function gridCell(value: unknown): GridCell {
  if (!isRecord(value) || !isRecord(value.variant) || !isQuantity(value.quantity)) return fail("a cell without its variant or quantity");
  const { variant, quantity, price, unpriced } = value;
  if (!Object.values(variant).every(isText)) return fail("a cell whose variant is not names");
  const names = variant as Record<string, string>;
  if (price === null || price === undefined) {
    const reason = isRecord(unpriced) && isText(unpriced.reason) ? unpriced.reason : "unknown";
    return { variant: names, quantity, price: null, reason };
  }
  if (!isRecord(price)) return fail("a price that is not decimals");
  return { variant: names, quantity, price: cellPrice(price), reason: null };
}

function gridScope(value: unknown): PriceGridScope {
  if (!isRecord(value) || !Array.isArray(value.quantities) || !value.quantities.every(isQuantity)
    || typeof value.site_quantities !== "boolean") {
    return fail("no scope");
  }
  const axes = isRecord(value.axes) ? Object.values(value.axes) : [];
  return {
    quantities: value.quantities, isSiteQuantities: value.site_quantities,
    variants: axes.flatMap((names) => (Array.isArray(names) ? names.filter(isText) : [])),
  };
}

// Fields it does not know are left alone: the service adds to the grid without a new kind
export function priceGrid(value: unknown): PriceGrid {
  if (!isRecord(value) || !isText(value.currency) || !CURRENCY_CODE.test(value.currency)
    || typeof value.vat_included !== "boolean") {
    return fail("no currency or vat_included");
  }
  const { quantities, axes, cells } = value;
  if (!Array.isArray(quantities) || !Array.isArray(axes) || !Array.isArray(cells)) return fail("no quantities, axes or cells");
  if (cells.length > MAX_CELLS) throw new GridTooLarge(`the price grid has ${cells.length} cells, over ${MAX_CELLS}`);
  return {
    currency: value.currency,
    isVatIncluded: value.vat_included,
    isSetupInPrint: value.setup_in_print_total === true,
    scope: gridScope(value.scope),
    quantities: quantities.map((each: unknown) => (isRecord(each) && isQuantity(each.quantity) ? each.quantity : fail("a quantity that is not a number"))),
    axes: axes.map(gridAxis),
    cells: cells.map(gridCell),
  };
}

// A cell's place in the site's order: its variant's place on each axis, -1 on one that does not apply to it, so the
// product without printing goes before its positions
function placesOf(cell: GridCell, axes: GridAxis[]): number[] {
  return axes.map((axis) => {
    const key = cell.variant[axis.key];
    if (key === undefined) return -1;
    const place = axis.variants.findIndex((variant) => variant.key === key);
    return place === -1 ? axis.variants.length : place;
  });
}

function namesOf(cell: GridCell, axes: GridAxis[]): (string | null)[] {
  return axes.map((axis) => {
    const key = cell.variant[axis.key];
    return key === undefined ? null : axis.variants.find((variant) => variant.key === key)?.label ?? key;
  });
}

function byPlaces(left: number[], right: number[]): number {
  for (const [index, place] of left.entries()) {
    const difference = place - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function tableCell({ price, quantity, reason }: GridCell, onlinePercent: number | null): PriceTableCell {
  if (price === null) return { reason: reason ?? "unknown" };
  // The two sums the card shows: the parts of thousands of cells would triple its answer
  const { unitPrice, total } = price;
  return onlinePercent === null ? { unitPrice, total } : { unitPrice, total, online: onlineRun(total, quantity, onlinePercent) };
}

interface GridRow {
  variant: Record<string, string>;
  places: number[];
  names: (string | null)[];
  cells: (PriceTableCell | null)[];
}

const reasonOf = (cell: PriceTableCell | null): string | null => (cell !== null && "reason" in cell ? cell.reason : null);

const hasPrice = ({ cells }: GridRow): boolean => cells.some((cell) => cell !== null && reasonOf(cell) === null);

// Every row without a price that names a choice, with the rows that choose the same and more beside it. Looked up by the
// axes a row names, a few sets a grid: comparing the rows of a large grid one by one would hold the app for seconds
function rowsOfChoices(rows: GridRow[]): { general: GridRow; own: GridRow[] }[] {
  const byAxes = [...Map.groupBy(rows, ({ variant }) => JSON.stringify(Object.keys(variant).sort()))]
    .map(([axes, group]) => ({ axes: JSON.parse(axes) as string[], group }));
  return byAxes.filter(({ axes }) => axes.length).flatMap(({ axes, group }) => {
    const choiceOf = ({ variant }: GridRow) => JSON.stringify(axes.map((axis) => variant[axis]));
    const narrower = byAxes.filter((each) => each.axes.length > axes.length && axes.every((axis) => each.axes.includes(axis)));
    const byChoice = Map.groupBy(narrower.flatMap((each) => each.group), choiceOf);
    return group.filter((row) => !hasPrice(row)).map((general) => ({ general, own: byChoice.get(choiceOf(general)) ?? [] }));
  });
}

// A site that does not take a quantity of a choice says so once, without the surcharges beside the choice: the reason
// stands in every row of the choice rather than in a row of its own. By the keys, as two articles may go by one name. A
// row of no choice at all is left as it is, and so is one whose reason would find no place among the rows of its choice
function withReasonsOfChoice(rows: GridRow[]): GridRow[] {
  const placed = rowsOfChoices(rows).filter(({ general, own }) => own.some(hasPrice) && general.cells.every((cell, column) => cell === null
    || own.some(({ cells }) => cells[column] === null || reasonOf(cells[column] ?? null) === reasonOf(cell))));
  const generals = new Set(placed.map(({ general }) => general));
  const filled = new Map<GridRow, GridRow["cells"]>();
  for (const { general, own } of placed) {
    for (const row of own) filled.set(row, (filled.get(row) ?? row.cells).map((cell, column) => cell ?? general.cells[column] ?? null));
  }
  return rows.filter((row) => !generals.has(row)).map((row) => ({ ...row, cells: filled.get(row) ?? row.cells }));
}

// onlinePercent: of the competitor's discount on an order placed online (src/competitors/online-discount.ts); null: none
export function priceTable(grid: PriceGrid, onlinePercent: number | null): PriceTable {
  const quantities = [...new Set(grid.quantities)].sort((left, right) => left - right);
  const rows = new Map<string, GridRow>();
  for (const cell of grid.cells) {
    // Every axis by name, so two variants with one label stay two rows
    const id = JSON.stringify(Object.entries(cell.variant).sort(([left], [right]) => (left < right ? -1 : 1)));
    const row = rows.get(id)
      ?? { variant: cell.variant, places: placesOf(cell, grid.axes), names: namesOf(cell, grid.axes), cells: quantities.map(() => null) };
    rows.set(id, row);
    const column = quantities.indexOf(cell.quantity);
    if (column !== -1) row.cells[column] = tableCell(cell, onlinePercent);
  }
  const seen = new Map<string, number>();
  return {
    quantities,
    axes: grid.axes.map(({ type, label }) => ({ type, label })),
    rows: withReasonsOfChoice([...rows.values()]).sort((left, right) => byPlaces(left.places, right.places)).map(({ names, cells }) => {
      const id = JSON.stringify(names);
      const repeat = (seen.get(id) ?? 0) + 1;
      seen.set(id, repeat);
      return { names, labels: names.filter((name) => name !== null), repeat, cells };
    }),
  };
}
