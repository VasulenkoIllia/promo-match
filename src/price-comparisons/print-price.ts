// The price of a run with the printing a comparison asks for, out of a competitor's collected grid (docs/integrations.md,
// «Порівняння цін»), with what it is made of; or why there is none. Only a quantity that was collected has a price: a
// setup is paid once a run, so no other quantity's price holds for it. Pure: nothing is collected or read here.
import { perPiece } from "../competitors/competitor-f.js";
import { type OnlinePrice, onlineRun } from "../competitors/online-discount.js";
import type { CellPrice, GridCell, PriceGrid } from "../competitors/price-grid.js";
import { gridGap } from "../competitors/price-sites.js";
import type { LastGrid } from "../competitors/price-snapshots.js";
import type { CompetitorCode } from "../competitors/supplier-codes.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";
import { byPlace, byPrint, choicesOf, type PlaceCells, placesOf } from "./print-places.js";
import { type GridAxes, indexedAxes, isOfPrinting, placeLabels, printLabels } from "./printing.js";
import { amountOfUnits, isDeliveryIncluded, pricedQuantities, units } from "./quantity-price.js";

// goods-print: the site has one price for the product and its printing; print-setup: it names no setup, and one there is
// stands in the printing; handling: what it charges a run without printing; other: a line of the site by its own name
export type PartKind = "goods" | "goods-print" | "print" | "print-setup" | "setup" | "handling" | "other";

export interface PricePart {
  kind: PartKind;
  // Of other alone
  name: string | null;
  // Per piece, signed: a surcharge may lower the price
  amount: string;
}

// The cheapest run of several cells
interface LowestRun {
  // Per piece without the delivery
  amount: string;
  // The others of them cost more
  isLowest: boolean;
  // The whole run, without the delivery too
  total: string;
  parts: PricePart[];
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  // An order placed online (src/competitors/online-discount.ts)
  online?: OnlinePrice;
}

// Why a price may be not of the printing asked for, which the screen says beside it (owner's decision 2026-12-30).
// unnamed: the site does not say which printing it is; unprinted: nor whether there is any; other: it is another one
export type PlaceDoubt = "unnamed" | "unprinted" | "other";

// The printing on one place, the lowest of its techniques and of the product's articles
export interface PlacePrice extends LowestRun {
  // As PlaceCells
  areaMm: number[] | null;
  // The site's own names of the places of this size the price is of; empty: it names none
  places: string[];
  // Absent: the price is of the printing asked for
  doubt?: PlaceDoubt;
  // The site's own name of the printing the price is of; empty: it names none
  print: string;
  // The articles or colours the price is of, by the site's names; empty: it is the same for all of them
  choices: string[];
  // The other printings of the place, the cheapest first
  others: { print: string; amount: string; isLowest: boolean }[];
  // How many more others there are
  unlisted: number;
}

// What a grid says of each of its prices
interface GridNote {
  currency: string;
  isVatIncluded: boolean;
  // false: some of the site's prices could not be read, and a lower one may be among them
  isComplete: boolean;
  // Not every kind of printing was collected: a cheaper one of the kind asked for may be among the rest
  isNarrow: boolean;
  // ISO
  collectedAt: string;
}

export interface CollectedPrice extends LowestRun, GridNote {
  // The lowest of all: of the product's articles, of the places and techniques of the printing
  kind: "collected";
  // The site's own names of the printing, then of its place
  prints: string[];
  // Each place apart, those without the printing too where the site has one there it does not tell of; absent without printing
  places?: PlacePrice[];
}

// What the site does sell by place, where it does not say that it is the printing asked for (print-unnamed) or says that it
// is another (print-absent): each with its doubt
export interface NearPrices extends GridNote {
  places: PlacePrice[];
}

export type NoPrintPrice =
  // No grid of the product yet
  | { kind: "not-collected" }
  // The grid is of other printings alone, or is not whole. isLeftOut: the product has more choices than one collection
  // takes, and this one was of the fewest quantities already, so another would bring no more
  | { kind: "print-not-collected"; isLeftOut?: true }
  // prints: the site's names that do not tell; empty: it has none
  | { kind: "print-unnamed"; prints: string[]; near?: NearPrices }
  // The whole grid has no such printing
  | { kind: "print-absent"; near?: NearPrices }
  // As own-steps of a daily price: those with a price, or where none has one, those collected
  | { kind: "quantity-not-collected"; quantities: number[]; isAll: boolean }
  // The collection service's word (src/competitors/price-grid.ts)
  | { kind: "site-reason"; reason: string };

export type PrintAnswer = CollectedPrice | NoPrintPrice;

export interface PrintQuestion {
  competitor: CompetitorCode;
  printing: ComparisonPrinting;
  quantities: number[];
  // The source's discount on an order placed online (onlineDiscountOf); null: none
  onlinePercent: number | null;
}

type PricedCell = GridCell & { price: CellPrice };
const isPriced = (cell: GridCell): cell is PricedCell => cell.price !== null;

// A run without the delivery: the owner compares prices without it (decision 2026-12-29)
function runOf({ total, delivery }: CellPrice): string {
  return delivery !== null && units(delivery) ? amountOfUnits(units(total) - units(delivery)) : total;
}

function signedPerPiece(sum: string, quantity: number): string {
  if (!sum.startsWith("-")) return perPiece(sum, quantity);
  const amount = perPiece(sum.slice(1), quantity);
  return amount === "0" ? amount : `-${amount}`;
}

// Every part the site names, a free setup of 0 among them. Where it names neither the product nor the printing, its first
// line is the two together (the service's contract: «Zwischensumme», «All-in», «Basispreis»)
function partsOf({ price, quantity }: PricedCell, { isSetupInPrint }: PriceGrid, isUnprinted: boolean): PricePart[] {
  const { goods, print, setup, others } = price;
  const isWhole = goods === null && print === null;
  const [whole] = isWhole ? others : [];
  const rest = isWhole ? others.slice(1) : others;
  const sums: [PartKind, string | null, string | null | undefined][] = [
    ["goods", null, goods],
    [isUnprinted ? "goods" : "goods-print", null, whole?.total],
    [isUnprinted ? "handling" : isSetupInPrint ? "print-setup" : "print", null, print],
    ["setup", null, setup],
    ...rest.map(({ label, total }): [PartKind, string, string] => ["other", label, total]),
  ];
  return sums.flatMap(([kind, name, sum]) => (sum === null || sum === undefined ? []
    : [{ kind, name, amount: signedPerPiece(sum, quantity) }]));
}

// A cell the service could not read says more than one the site does not sell: there may be a price
const TELLING_REASONS = ["failed", "below_minimum", "above_maximum", "not_at_quantity"];

function siteReason(cells: GridCell[]): NoPrintPrice {
  const reasons = cells.map((cell) => cell.reason ?? "unknown");
  return { kind: "site-reason", reason: TELLING_REASONS.find((each) => reasons.includes(each)) ?? reasons[0] ?? "unknown" };
}

// Of the choice whatever its quantity; every other word of the service is of the cell's own quantity alone, "on_request"
// too: competitor-a asks for a quote at some quantities of a choice it has prices for
const LASTING_REASON = "not_offered";

// Why there is no price for a quantity, out of cells of which none has one
function unpricedAt(cells: GridCell[], quantity: number): NoPrintPrice {
  const own = cells.filter((cell) => cell.quantity === quantity);
  if (own.length) return siteReason(own);
  if (cells.every((cell) => cell.reason === LASTING_REASON)) return siteReason(cells);
  return { kind: "quantity-not-collected", ...pricedQuantities(cells.map((cell) => cell.quantity), quantity) };
}

// What the prices of a grid are read with
interface Reading extends Pick<PrintQuestion, "competitor" | "onlinePercent"> {
  grid: PriceGrid;
  axes: GridAxes;
  isUnprinted: boolean;
}

// cells: of one quantity, at least one. cheapest: those that cost the lowest
function lowestOf(cells: PricedCell[], { grid, competitor, onlinePercent, isUnprinted }: Reading): { run: LowestRun; cheapest: PricedCell[] } {
  const runs = cells.map((each) => ({ cell: each, sum: units(runOf(each.price)) }));
  const lowest = runs.reduce((left, right) => (right.sum < left.sum ? right : left));
  const { cell: { price, quantity } } = lowest;
  const total = runOf(price);
  const cheapest = runs.filter(({ sum }) => sum === lowest.sum).map(({ cell }) => cell);
  return {
    cheapest,
    run: {
      // The site's own price per piece, unless the delivery is taken out of it
      amount: total === price.total ? price.unitPrice : signedPerPiece(total, quantity),
      isLowest: cheapest.length < runs.length,
      total,
      parts: partsOf(lowest.cell, grid, isUnprinted),
      isDeliveryIncluded: isDeliveryIncluded(competitor, null, price.delivery),
      ...(onlinePercent === null ? {} : { online: { percent: onlinePercent, amount: onlineRun(total, quantity, onlinePercent).unitPrice } }),
    },
  };
}

// Of the other printings of a place: competitor-c has over a dozen on some, and the product's card lists them all
const MAX_OTHERS = 5;

function placePrice({ areaMm, cells }: PlaceCells<PricedCell>, reading: Reading): PlacePrice {
  const { axes } = reading;
  const { run, cheapest } = lowestOf(cells, reading);
  const printOf = (cell: PricedCell) => printLabels(cell, axes).join(", ");
  const [print = ""] = cheapest.map(printOf);
  // Another technique may cost the same on other articles: the price is not said to be of those
  const own = cheapest.filter((cell) => printOf(cell) === print);
  const others = byPrint(cells, axes).filter((each) => each.print !== print).map((each) => ({ print: each.print, ...lowestOf(each.cells, reading).run }))
    .sort((left, right) => units(left.total) - units(right.total));
  return {
    ...run, areaMm, places: placesOf(own, axes), print, choices: choicesOf(cells, own, axes),
    others: others.slice(0, MAX_OTHERS).map(({ print: name, amount, isLowest }) => ({ print: name, amount, isLowest })),
    unlisted: Math.max(0, others.length - MAX_OTHERS),
  };
}

const isPrinted = (cell: GridCell, { axes }: Reading): boolean => isOfPrinting("none", cell, axes) === false;

// asked: of the printing asked for; untold: of one the site does not tell of, which stand only where the first have no price
function askedPlaces(asked: PricedCell[], untold: PricedCell[], reading: Reading): PlacePrice[] {
  const ofAsked = new Set(asked);
  return byPlace([...asked, ...untold], reading.axes).map(({ areaMm, cells }) => {
    const own = cells.filter((cell) => ofAsked.has(cell));
    return own.length ? placePrice({ areaMm, cells: own }, reading) : { ...placePrice({ areaMm, cells }, reading), doubt: "unnamed" };
  });
}

// Of the cells of a place that may hold no printing none is taken where another surely holds one: it would be the cheaper
function doubtedPlaces(cells: PricedCell[], doubt: PlaceDoubt, reading: Reading): PlacePrice[] {
  return byPlace(cells, reading.axes).map(({ areaMm, cells: all }) => {
    const printed = all.filter((cell) => isPrinted(cell, reading));
    return { ...placePrice({ areaMm, cells: printed.length ? printed : all }, reading), doubt: printed.length ? doubt : "unprinted" };
  });
}

// One answer for each of the quantities, in their order
export function printPrices({ grid, collectedAt, isComplete }: Omit<LastGrid, "modelId">, question: PrintQuestion): PrintAnswer[] {
  const { competitor, printing, quantities, onlinePercent } = question;
  const axes = indexedAxes(grid.axes);
  const isUnprinted = printing === "none";
  const reading: Reading = { grid, axes, competitor, onlinePercent, isUnprinted };
  const { currency, isVatIncluded } = grid;
  const note: GridNote = { currency, isVatIncluded, isComplete, isNarrow: !isUnprinted && grid.scope.variants.length > 0, collectedAt };
  const answers = Map.groupBy(grid.cells, (cell) => isOfPrinting(printing, cell, axes));
  const matching = answers.get(true) ?? [];
  const untold = answers.get(null) ?? [];
  // Of the product or a choice of it as a whole
  const general = answers.get(undefined) ?? [];

  const pricedAt = (cells: GridCell[], quantity: number): PricedCell[] => cells.filter(isPriced).filter((cell) => cell.quantity === quantity);
  const near = (cells: GridCell[], doubt: PlaceDoubt, quantity: number): { near?: NearPrices } => {
    const priced = isUnprinted ? [] : pricedAt(cells, quantity);
    return priced.length ? { near: { ...note, places: doubtedPlaces(priced, doubt, reading) } } : {};
  };
  // cells: whose names do not tell, or with no name of a printing at all. With a printing asked for, their prices are
  // shown too, so a quantity without them is answered as any other
  const unnamedAt = (cells: GridCell[], prints: string[], quantity: number): NoPrintPrice => {
    const priced = near(cells, "unnamed", quantity);
    if (isUnprinted || priced.near) return { kind: "print-unnamed", prints, ...priced };
    const reasons = general.filter((cell) => cell.quantity === quantity && !isPriced(cell));
    return reasons.length ? siteReason(reasons) : unpricedAt(cells, quantity);
  };

  const missing = (quantity: number): NoPrintPrice => {
    if (general.length === grid.cells.length) {
      return general.some(isPriced) ? unnamedAt(general, [], quantity) : unpricedAt(general, quantity);
    }
    if (grid.scope.variants.length || !isComplete) {
      const { variants, isSiteQuantities, quantities: asked } = grid.scope;
      // A collection of fewer quantities has room for more choices
      const isAsNarrow = !variants.length && !isSiteQuantities && asked.length <= quantities.length;
      const isLeftOut = isAsNarrow && gridGap(competitor, isComplete, grid) === "left-out";
      return { kind: "print-not-collected", ...(isLeftOut ? { isLeftOut } : {}) };
    }
    if (untold.length) return unnamedAt(untold, [...new Set(untold.map((cell) => printLabels(cell, axes).join(", ")))], quantity);
    const others = (answers.get(false) ?? []).filter((cell) => isOfPrinting("none", cell, axes) !== true);
    return { kind: "print-absent", ...near(others, "other", quantity) };
  };

  // cells: at least one
  const collected = (cells: PricedCell[], quantity: number): CollectedPrice => {
    const { run, cheapest: [cell] } = lowestOf(cells, reading);
    return {
      kind: "collected", ...run, ...note, prints: cell ? [...printLabels(cell, axes), ...placeLabels(cell, axes)] : [],
      ...(isUnprinted ? {} : { places: askedPlaces(cells, pricedAt(untold, quantity).filter((cell) => isPrinted(cell, reading)), reading) }),
    };
  };

  return quantities.map((quantity) => {
    if (!matching.length) return missing(quantity);
    const cells = matching.filter((cell) => cell.quantity === quantity);
    const priced = cells.filter(isPriced);
    if (priced.length) return collected(priced, quantity);
    if (cells.length) return siteReason(cells);
    const reasons = general.filter((cell) => cell.quantity === quantity);
    if (reasons.length) return siteReason(reasons);
    const others = matching.filter(isPriced).map((cell) => cell.quantity);
    return others.length ? { kind: "quantity-not-collected", ...pricedQuantities(others, quantity) } : unpricedAt(matching, quantity);
  });
}

// Kinds an earlier grid may have the answer to: this one was asked for less
const NOT_IN_GRID: readonly string[] = ["quantity-not-collected", "print-not-collected"];
const TOLD: readonly string[] = ["collected", "site-reason"];
const isTold = (answer: PrintAnswer): boolean => TOLD.includes(answer.kind) || (answer.kind === "print-unnamed" && answer.near !== undefined);

export const isInEarlier = (answers: PrintAnswer[]): boolean => answers.some(({ kind }) => NOT_IN_GRID.includes(kind));

// The answers of a product's newer grid, and where it was not asked, those of an earlier one: a collection of a
// comparison asks for its own quantities alone (owner's decision 2026-12-30), and the prices of the others must stay
export function withEarlier(answers: PrintAnswer[], earlier: PrintAnswer[]): PrintAnswer[] {
  return answers.map((answer, index) => {
    const other = earlier[index];
    return other && NOT_IN_GRID.includes(answer.kind) && isTold(other) ? other : answer;
  });
}
