// How the table of a competitor's collected prices is laid out (catalog/PriceGridTable.tsx). Every site has choices of its
// own, up to a dozen of them, so a row says only what tells it from the others: a choice all rows share goes above the
// table, and the choices nobody can order now go below it. Pure.
import type { PriceTable, PriceTableCell } from "./prices-api";

// axis: null where the name says by itself what it is, a kind of printing and its place
export interface ChoiceName {
  axis: string | null;
  name: string;
}

export const choiceText = ({ axis, name }: ChoiceName): string => (axis === null ? name : `${axis}: ${name}`);

export interface PriceRow {
  id: string;
  // The kind of printing where the site has one, else the first choice that differs; null: the product has no choices
  head: ChoiceName | null;
  details: ChoiceName[];
  // Over 1 for a row named as an earlier one
  repeat: number;
  cells: (PriceTableCell | null)[];
  // The one reason of a row without any price; null: it has prices, or reasons of several kinds
  reason: string | null;
}

export interface PriceRows {
  shared: ChoiceName[];
  rows: PriceRow[];
  // The choices the site shows and does not sell now, by their names, with the axes where there are several, each once and with how many go by it over one: articles
  // of one name are told apart by their numbers alone, and another of them may be on sale
  unoffered: string[];
}

type TableRow = PriceTable["rows"][number];

const NOT_OFFERED = "not_offered";

const reasonOf = (cell: PriceTableCell | null): string | null => (cell !== null && "reason" in cell ? cell.reason : null);

function onlyReason({ cells }: TableRow): string | null {
  const reasons = new Set(cells.map(reasonOf));
  const [reason = null] = reasons;
  return reasons.size === 1 ? reason : null;
}

// The places of the choices every row makes the same way; none when nothing would be left to tell the rows apart
function sharedPlaces(rows: TableRow[], count: number): Set<number> {
  const [first] = rows;
  if (!first || rows.length === 1) return new Set();
  const shared = Array.from({ length: count }, (_axis, index) => index)
    .filter((index) => first.names[index] !== null && rows.every((row) => row.names[index] === first.names[index]));
  return shared.length < count ? new Set(shared) : new Set();
}

function countedNames(names: string[]): string[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => (count > 1 ? `${name} (${count})` : name));
}

export function priceRows({ axes, rows: all }: PriceTable): PriceRows {
  // A row of no choice has no name to be listed by
  const isUnoffered = (row: TableRow): boolean => onlyReason(row) === NOT_OFFERED && row.names.some((name) => name !== null);
  const unoffered = all.filter(isUnoffered);
  const rows = all.filter((row) => !isUnoffered(row));
  const shared = sharedPlaces(rows, axes.length);
  const countOf = (type: string): number => axes.filter((axis) => axis.type === type).length;
  const isPlain = (type: string): boolean =>
    (type === "print_option" || type === "print_position") && countOf("print_option") === 1 && countOf(type) === 1;
  const choice = (index: number, name: string): ChoiceName => {
    const axis = axes[index];
    return { axis: axis && !isPlain(axis.type) ? axis.label : null, name };
  };
  const chosen = ({ names }: TableRow) => names.flatMap((name, index) => (name === null ? [] : [{ index, name }]));

  return {
    shared: rows[0] ? chosen(rows[0]).filter(({ index }) => shared.has(index)).map(({ index, name }) => ({ axis: axes[index]?.label ?? null, name })) : [],
    rows: rows.map((row) => {
      const own = chosen(row).filter(({ index }) => !shared.has(index));
      const shown = own.length ? own : chosen(row);
      const head = shown.find(({ index }) => axes[index]?.type === "print_option") ?? shown[0];
      return {
        id: JSON.stringify([row.names, row.repeat]), head: head ? choice(head.index, head.name) : null,
        details: shown.filter((each) => each !== head).map(({ index, name }) => choice(index, name)),
        repeat: row.repeat, cells: row.cells, reason: onlyReason(row),
      };
    }),
    unoffered: countedNames(unoffered.map((row) => {
      const names = chosen(row);
      return names.length === 1 ? names.map(({ name }) => name).join() : names.map(({ index, name }) => choiceText(choice(index, name))).join(", ");
    })),
  };
}
