// The cells of a competitor's collected grid by where the printing goes (docs/integrations.md, «Місця друку»; owner's
// decision 2026-12-30: prices of different places are not compared as if they were one). A place is told by the size of
// its field, which the sites write alike for the same product, while each has a name of its own for it. Pure.
import type { GridCell } from "../competitors/price-grid.js";
import { choiceLabels, type GridAxes, placeAreas, placeLabels, printLabels } from "./printing.js";

export interface PlaceCells<Cell extends GridCell> {
  // Millimetres, ascending, as the sites write the sides in any order; one side of a round field; null: the site names
  // no size, or more places than one
  areaMm: number[] | null;
  cells: Cell[];
}

const unique = (names: string[]): string[] => [...new Set(names)];

function areaOf(cell: GridCell, axes: GridAxes): number[] | null {
  const [area] = placeAreas(cell, axes);
  return area && placeLabels(cell, axes).length === 1 ? area.toSorted((left, right) => left - right) : null;
}

export function byPlace<Cell extends GridCell>(cells: Cell[], axes: GridAxes): PlaceCells<Cell>[] {
  const groups = Map.groupBy(cells, (cell) => JSON.stringify(areaOf(cell, axes) ?? placeLabels(cell, axes).join(", ")));
  return [...groups.values()].flatMap((own) => {
    const [first] = own;
    return first ? [{ areaMm: areaOf(first, axes), cells: own }] : [];
  });
}

// The site's own names of the places of some cells; empty: it names none
export const placesOf = (cells: GridCell[], axes: GridAxes): string[] =>
  unique(cells.map((cell) => placeLabels(cell, axes).join(", ")).filter((name) => name !== ""));

export function byPrint<Cell extends GridCell>(cells: Cell[], axes: GridAxes): { print: string; cells: Cell[] }[] {
  return [...Map.groupBy(cells, (cell) => printLabels(cell, axes).join(", "))].map(([print, own]) => ({ print, cells: own }));
}

// The articles, colours or materials a price is of, by the site's names; empty: it is the same for all of them.
// cells: every one of the place; chosen: those of the price
export function choicesOf(cells: GridCell[], chosen: GridCell[], axes: GridAxes): string[] {
  const choice = (cell: GridCell) => choiceLabels(cell, axes).join(", ");
  const own = unique(chosen.map(choice));
  return own.length === new Set(cells.map(choice)).size ? [] : own.filter((name) => name !== "");
}
