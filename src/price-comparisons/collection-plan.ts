// Which competitors' pages «Зібрати всі ціни» asks for (docs/integrations.md, «Збір для порівняння»): read off the very
// answers the table shows, so the count on the button and the pages collected are the same. Pure.
import { PRICE_SITES, type PricePace } from "../competitors/price-sites.js";
import { type CompetitorCode, isCompetitorCode } from "../competitors/supplier-codes.js";
import type { ComparisonRow, OfferPrice } from "./table.js";

// The owner's decision 2026-12-30: prices collected before that are collected again
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const isStale = (collectedAt: string, nowMs: number): boolean => nowMs - Date.parse(collectedAt) > STALE_MS;
// The collection service's word for a price it could not read, which another collection may
const UNREAD = "failed";

export interface PageToCollect {
  // The competitor's product
  modelId: number;
  code: CompetitorCode;
}

export interface SiteToCollect {
  code: CompetitorCode;
  pages: number;
  // How long a collection takes there
  pace: PricePace;
  // false: the service does not collect its prices now, so none of the pages is asked for
  canCollect: boolean;
}

// The site's own word (no such printing, below its minimum) is an answer, and a daily price is the import's
export function isToCollect(price: OfferPrice, nowMs: number): boolean {
  switch (price.kind) {
    case "not-collected":
    case "quantity-not-collected":
      return true;
    case "print-not-collected":
      return !price.isLeftOut;
    case "site-reason":
      return price.reason === UNREAD;
    case "collected":
      return isStale(price.collectedAt, nowMs);
    // The word stays an answer, but the prices shown beside it grow old as any other
    case "print-unnamed":
    case "print-absent":
      return price.near !== undefined && isStale(price.near.collectedAt, nowMs);
    default:
      return false;
  }
}

// In the order of the rows; a page that stands in two rows is asked for once
export function pagesToCollect(rows: ComparisonRow[], nowMs: number): PageToCollect[] {
  const pages = new Map<number, PageToCollect>();
  for (const { item, offers } of rows) {
    for (const { modelId, source: { code }, prices } of offers) {
      // A competitor's product off its site stays in the comparison as its own row
      const isGone = modelId === item.modelId && !item.isActive;
      if (!isGone && isCompetitorCode(code) && prices.some((price) => isToCollect(price, nowMs))) pages.set(modelId, { modelId, code });
    }
  }
  return [...pages.values()];
}

export async function sitesToCollect(pages: PageToCollect[], canCollect: (code: CompetitorCode) => Promise<boolean>): Promise<SiteToCollect[]> {
  const sites = [...Map.groupBy(pages, (page) => page.code)].sort(([left], [right]) => (left < right ? -1 : 1));
  return Promise.all(sites.map(async ([code, own]) =>
    ({ code, pages: own.length, pace: PRICE_SITES[code].pace, canCollect: await canCollect(code) })));
}
