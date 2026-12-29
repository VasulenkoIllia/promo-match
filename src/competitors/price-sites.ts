// What differs from site to site in the prices on request (docs/integrations.md, «Збір цін на запит»; the collection
// service's description of its sources and its trial orders of 2026-12-28): how long a collection takes, whether an
// order may be held to some kinds of printing, and what a price holds. Which sites can be collected at all is the
// service's to say (GET /v1/sources), never a list here. Pure.
import type { PriceGrid } from "./price-grid.js";
import type { CompetitorCode } from "./supplier-codes.js";

// quick: a minute at most for most products; minutes: up to two for a quantity, some nine for the whole scale; long:
// some five minutes for the whole scale, up to thirty for a product of many choices
export type PricePace = "quick" | "minutes" | "long";

interface PriceSite {
  pace: PricePace;
  // The site's names of its kinds of printing are in the import and narrow an order; the service refuses the axis for
  // some of the others and keys it by codes for others, so they are always collected whole
  hasPrintChoice: boolean;
  // Its grid says which printing a price is with; no collection would tell it otherwise
  isPrintNamed: boolean;
}

export const PRICE_SITES: Record<CompetitorCode, PriceSite> = {
  "competitor-a": { pace: "minutes", hasPrintChoice: true, isPrintNamed: true },
  "competitor-b": { pace: "quick", hasPrintChoice: false, isPrintNamed: false },
  "competitor-c": { pace: "quick", hasPrintChoice: false, isPrintNamed: true },
  "competitor-d": { pace: "quick", hasPrintChoice: false, isPrintNamed: true },
  "competitor-e": { pace: "quick", hasPrintChoice: false, isPrintNamed: true },
  "competitor-f": { pace: "long", hasPrintChoice: false, isPrintNamed: true },
  "competitor-g": { pace: "quick", hasPrintChoice: false, isPrintNamed: true },
};

// What the prices of a grid hold beside the product, for the screen to say above the table:
// - all-in: the row's printing, the setup and the delivery;
// - no-delivery: the row's printing, the setup and the site's other charges, the delivery apart;
// - options-delivered: the row's options and the delivery;
// - unprinted: the product alone, the printing apart; printed-setup-unknown: the printing is in the price. The site
//   names no setup or delivery with either.
export type GridTerms = "all-in" | "no-delivery" | "options-delivered" | "unprinted" | "printed-setup-unknown";

const TERMS: Record<Exclude<CompetitorCode, "competitor-b">, GridTerms> = {
  "competitor-a": "all-in",
  "competitor-c": "no-delivery",
  "competitor-d": "no-delivery",
  "competitor-e": "all-in",
  "competitor-f": "options-delivered",
  "competitor-g": "no-delivery",
};

// null: the grid does not say
export function gridTerms(code: CompetitorCode, { axes }: PriceGrid): GridTerms | null {
  if (code !== "competitor-b") return TERMS[code];
  // Its grid is one scale, with the printing or without it, and the only variant of its only axis says which
  const isUnprinted = new Set(axes.flatMap((axis) => axis.variants.map((variant) => variant.print.isUnprinted)));
  if (isUnprinted.size !== 1) return null;
  return isUnprinted.has(true) ? "unprinted" : isUnprinted.has(false) ? "printed-setup-unknown" : null;
}

// Why a grid is not whole:
// - unread: cells the service could not read, each says so;
// - unread-or-more: the same of a site whose products may have more choices than one collection takes: the service does
//   not say then whether some are left out too;
// - left-out: the product has more choices than one collection may ask the site for, and the rest have no rows;
// - unconfirmed: every cell was read, and the service's check of the page at the end failed.
export type GridGap = "unread" | "unread-or-more" | "left-out" | "unconfirmed";

// The reason of a cell the service could not read
const UNREAD = "failed";

export function gridGap(code: CompetitorCode, isComplete: boolean, { cells }: PriceGrid): GridGap | null {
  if (isComplete) return null;
  const isUnread = cells.some((cell) => cell.reason === UNREAD);
  if (code === "competitor-f") return isUnread ? "unread-or-more" : "left-out";
  return isUnread ? "unread" : "unconfirmed";
}
