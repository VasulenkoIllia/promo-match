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
import { indexedAxes, isOfPrinting, placeLabels, printLabels } from "./printing.js";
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

export interface CollectedPrice {
  kind: "collected";
  // Per piece without the delivery, the lowest of the product's articles, of the places and techniques of the printing
  amount: string;
  currency: string;
  // The same printing costs differently by article, place or technique
  isLowest: boolean;
  // The whole run, without the delivery too
  total: string;
  parts: PricePart[];
  // The site's own names of the printing, then of its place
  prints: string[];
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  isVatIncluded: boolean;
  // false: some of the site's prices could not be read, and a lower one may be among them
  isComplete: boolean;
  // Not every kind of printing was collected: a cheaper one of the kind asked for may be among the rest
  isNarrow: boolean;
  // ISO
  collectedAt: string;
  // An order placed online (src/competitors/online-discount.ts)
  online?: OnlinePrice;
}

export type NoPrintPrice =
  // No grid of the product yet
  | { kind: "not-collected" }
  // The grid is of other printings alone, or is not whole. isLeftOut: the product has more choices than one collection
  // takes, and this one was of the fewest quantities already, so another would bring no more
  | { kind: "print-not-collected"; isLeftOut?: true }
  // prints: the site's names that do not tell; empty: it has none
  | { kind: "print-unnamed"; prints: string[] }
  // The whole grid has no such printing
  | { kind: "print-absent" }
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

// One answer for each of the quantities, in their order
export function printPrices({ grid, collectedAt, isComplete }: Omit<LastGrid, "modelId">, question: PrintQuestion): PrintAnswer[] {
  const { competitor, printing, quantities, onlinePercent } = question;
  const axes = indexedAxes(grid.axes);
  const answers = Map.groupBy(grid.cells, (cell) => isOfPrinting(printing, cell, axes));
  const matching = answers.get(true) ?? [];
  // Of the product or a choice of it as a whole
  const general = answers.get(undefined) ?? [];

  const missing = (quantity: number): NoPrintPrice => {
    if (general.length === grid.cells.length) {
      return general.some(isPriced) ? { kind: "print-unnamed", prints: [] } : unpricedAt(general, quantity);
    }
    if (grid.scope.variants.length || !isComplete) {
      const { variants, isSiteQuantities, quantities: asked } = grid.scope;
      // A collection of fewer quantities has room for more choices
      const isAsNarrow = !variants.length && !isSiteQuantities && asked.length <= quantities.length;
      const isLeftOut = isAsNarrow && gridGap(competitor, isComplete, grid) === "left-out";
      return { kind: "print-not-collected", ...(isLeftOut ? { isLeftOut } : {}) };
    }
    const unnamed = answers.get(null) ?? [];
    if (unnamed.length) return { kind: "print-unnamed", prints: [...new Set(unnamed.map((cell) => printLabels(cell, axes).join(", ")))] };
    return { kind: "print-absent" };
  };

  // cells: at least one
  const collected = (cells: PricedCell[], quantity: number): CollectedPrice => {
    const runs = cells.map((each) => ({ cell: each, sum: units(runOf(each.price)) }));
    const lowest = runs.reduce((left, right) => (right.sum < left.sum ? right : left));
    const { cell } = lowest;
    const { price } = cell;
    const total = runOf(price);
    return {
      kind: "collected",
      // The site's own price per piece, unless the delivery is taken out of it
      amount: total === price.total ? price.unitPrice : signedPerPiece(total, quantity),
      currency: grid.currency,
      isLowest: runs.some(({ sum }) => sum !== lowest.sum),
      total,
      parts: partsOf(cell, grid, printing === "none"),
      prints: [...printLabels(cell, axes), ...placeLabels(cell, axes)],
      isDeliveryIncluded: isDeliveryIncluded(competitor, null, price.delivery),
      isVatIncluded: grid.isVatIncluded,
      isComplete,
      isNarrow: printing !== "none" && grid.scope.variants.length > 0,
      collectedAt,
      ...(onlinePercent === null ? {}
        : { online: { percent: onlinePercent, amount: onlineRun(total, quantity, onlinePercent).unitPrice } }),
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

export const isInEarlier = (answers: PrintAnswer[]): boolean => answers.some(({ kind }) => NOT_IN_GRID.includes(kind));

// The answers of a product's newer grid, and where it was not asked, those of an earlier one: a collection of a
// comparison asks for its own quantities alone (owner's decision 2026-12-30), and the prices of the others must stay
export function withEarlier(answers: PrintAnswer[], earlier: PrintAnswer[]): PrintAnswer[] {
  return answers.map((answer, index) => {
    const other = earlier[index];
    return other && NOT_IN_GRID.includes(answer.kind) && TOLD.includes(other.kind) ? other : answer;
  });
}
