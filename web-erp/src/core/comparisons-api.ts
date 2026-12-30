// «Порівняння цін» (src/price-comparisons/routes.ts, docs/integrations.md, «Порівняння цін»): the shapes copied from
// src/price-comparisons/store.ts, table.ts, quantity-price.ts, print-price.ts, collection-plan.ts and collection.ts
// rather than imported. No paid call; a competitor's site is visited by a collection alone.
import { call, JSON_HEADERS, type OnlinePrice, type PriceTerms } from "./api";
import type { CatalogItem, MatchedModel } from "./catalog-api";

const COMPARISONS_TIMEOUT_MS = 20_000;
const PATH = "/api/price-comparisons";

export interface ComparisonSummary {
  id: number;
  name: string;
  quantities: number[];
  products: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ComparisonList {
  // The last changed first
  comparisons: ComparisonSummary[];
  // false: more than the list holds
  isComplete: boolean;
}

export interface RunPrice {
  kind: "price";
  // Per piece, the lowest of the product's variants
  amount: string;
  currency: string;
  // The variants cost differently at this quantity
  isLowest: boolean;
  online?: OnlinePrice;
  // From our purchase price, signed; only of a price without printing and delivery
  difference?: { amount: string; percent: number };
}

// Why a quantity has no price
export type NoPrice =
  | { kind: "no-price" }
  | { kind: "minimum"; quantity: number }
  | { kind: "maximum"; quantity: number }
  | { kind: "increment"; minimum: number; increment: number }
  // Only these quantities have a price, ascending
  // isAll: false, only the nearest priced quantities
  | { kind: "own-steps"; quantities: number[]; isAll: boolean };

export type QuantityPrice = RunPrice | NoPrice;

export const PRINTINGS = ["none", "one_color", "full_color", "engraving"] as const;
export type Printing = (typeof PRINTINGS)[number];

export interface PricePart {
  // goods-print: the site has one price for the two; print-setup: the setup is in it; handling: of a run without
  // printing; other: a line of the site by its own name
  kind: "goods" | "goods-print" | "print" | "print-setup" | "setup" | "handling" | "other";
  name: string | null;
  // Per piece, signed
  amount: string;
}

// The cheapest of several runs of the grid collected on request, without the delivery
interface LowestRun {
  // Per piece
  amount: string;
  // The others cost more
  isLowest: boolean;
  // The whole run
  total: string;
  parts: PricePart[];
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  online?: OnlinePrice;
}

// Why a price may be not of the printing asked for. unnamed: the site does not say which printing it is; unprinted: nor
// whether there is any; other: it is another one
export type PlaceDoubt = "unnamed" | "unprinted" | "other";

// The printing on one place
export interface PlacePrice extends LowestRun {
  // Millimetres, ascending, one side of a round field; null: the site gives no size
  areaMm: number[] | null;
  // The site's own names: of the places of this size, of the printing (empty: it names none) and of the articles or
  // colours the price is of (none: it is the same for all of them)
  places: string[];
  print: string;
  choices: string[];
  // Absent: the price is of the printing asked for
  doubt?: PlaceDoubt;
  // The other printings of the place, the cheapest first, and how many more there are
  others: { print: string; amount: string; isLowest: boolean }[];
  unlisted: number;
}

// What a grid says of each of its prices
export interface GridNote {
  currency: string;
  isVatIncluded: boolean;
  // false: some of the site's prices could not be read
  isComplete: boolean;
  // Not every kind of printing was collected: a cheaper one may be among the rest
  isNarrow: boolean;
  collectedAt: string;
}

export interface CollectedPrice extends LowestRun, GridNote {
  // The lowest of the same printing
  kind: "collected";
  // The site's own names of the printing, then of its place
  prints: string[];
  // Each place apart, those with a printing the site does not tell of among them; absent without printing
  places?: PlacePrice[];
}

// What the site does sell with a printing where it is not said to be the one asked for, or is another
export interface NearPrices extends GridNote {
  places: PlacePrice[];
}

// Why there is no price with the comparison's printing
export type NoPrintPrice =
  | { kind: "not-collected" }
  // isLeftOut: the product has more choices than one collection takes, and another would bring no more
  | { kind: "print-not-collected"; isLeftOut?: true }
  // The site's names that do not tell; empty: it has none
  | { kind: "print-unnamed"; prints: string[]; near?: NearPrices }
  | { kind: "print-absent"; near?: NearPrices }
  | { kind: "quantity-not-collected"; quantities: number[]; isAll: boolean }
  // The collection service's word
  | { kind: "site-reason"; reason: string };

// daily: without printing the daily price that holds one or may; with a printing that of a site whose grid names none
export type OfferPrice = QuantityPrice | CollectedPrice | (NoPrintPrice & { daily?: QuantityPrice });

export interface ComparisonOffer extends MatchedModel {
  pageUrl: string | null;
  // These three are of the daily price
  priceTerms: PriceTerms | null;
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  collectedAt: string | null;
  // One for each of the comparison's quantities, in their order
  prices: OfferPrice[];
  // Put beside the product in this comparison, no pair gives it: it may be another product
  isAddedHere: boolean;
}

export interface Purchase {
  // null: the supplier was never imported to the end
  importedAt: string | null;
  prices: QuantityPrice[];
}

export interface ComparisonRow {
  // What the row is removed by
  modelId: number;
  item: CatalogItem;
  // null: the row is of a competitor's product with no supplier's model, with several, or put there alone
  purchase: Purchase | null;
  // false: the product alone, its pairs not looked at
  isPaired: boolean;
  offers: ComparisonOffer[];
  // Those a pair gives and people took off this row
  removed: MatchedModel[];
}

export interface ComparisonTable {
  id: number;
  name: string;
  // Ascending
  quantities: number[];
  // Empty: every one
  competitors: string[];
  printing: Printing;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  sources: { code: string; name: string }[];
  rows: ComparisonRow[];
  // The pages a collection would ask for now, by site
  toCollect: SiteToCollect[];
}

export interface SiteToCollect {
  code: string;
  pages: number;
  // How long a collection takes there
  pace: "quick" | "minutes" | "long";
  // false: its prices cannot be collected now
  canCollect: boolean;
}

export interface CollectionSite {
  code: string;
  pages: number;
  done: number;
  collecting: number;
  // Not ordered yet; of a stopped run, never to be
  waiting: number;
  // The pages being read this moment, their prices, and how much of those pages that is, in pages: 1.5 of three; null: none
  // is being read, or it is not known yet
  now: { pages: number; done: number; expected: number; isExpectedFinal: boolean; pagesDone: number } | null;
  // Why none is being read though some are to be; null: one is, or it is not known
  hold: { reason: string; resumeAfter: string | null } | null;
  // reason: a code of core/prices-text.ts
  failures: { modelId: number; name: string; reason: string }[];
}

export interface CollectionRun {
  id: number;
  quantities: number[];
  createdAt: string;
  stoppedAt: string | null;
  // null: some of its pages wait or are being collected
  finishedAt: string | null;
  // Why nothing is being ordered though pages wait: the service has no room, refuses the key or does not answer
  pause: "busy" | "refused" | "silent" | null;
  // About how long the rest takes; null: it is over, or there is nothing to count by
  leftSeconds: number | null;
  sites: CollectionSite[];
}

export interface ComparisonChange {
  name?: string;
  quantities?: number[];
  competitors?: string[];
  printing?: Printing;
  isArchived?: boolean;
}

export type AddedItem =
  | { isAdded: true; modelId: number; isNew: boolean }
  // The competitor's product is several suppliers' models: one of them is to be picked and added
  | { isAdded: false; suppliers: MatchedModel[] };

export function fetchComparisons(isArchivedShown: boolean, signal: AbortSignal): Promise<ComparisonList> {
  return call<ComparisonList>(`${PATH}?isArchivedShown=${isArchivedShown}`, {}, COMPARISONS_TIMEOUT_MS, ["comparisons"], signal);
}

export function createComparison(name: string): Promise<ComparisonSummary> {
  return call<ComparisonSummary>(PATH, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ name }) },
    COMPARISONS_TIMEOUT_MS, ["quantities"]);
}

const TABLE_LISTS = ["quantities", "competitors", "sources", "rows", "toCollect"];

export function fetchComparison(id: number, signal: AbortSignal): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}`, {}, COMPARISONS_TIMEOUT_MS, TABLE_LISTS, signal);
}

export function changeComparison(id: number, change: ComparisonChange): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(change) },
    COMPARISONS_TIMEOUT_MS, TABLE_LISTS);
}

export interface AddHow {
  // With the same product at the competitors and its supplier, else alone
  isPaired: boolean;
  // Picked of the several suppliers the first answer named
  supplierModelId?: number;
}

export function addToComparison(id: number, modelId: number, how: AddHow): Promise<AddedItem> {
  return call<AddedItem>(`${PATH}/${id}/items/${modelId}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(how) },
    COMPARISONS_TIMEOUT_MS, []);
}

export function changeComparisonItem(id: number, modelId: number, isPaired: boolean): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}/items/${modelId}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ isPaired }) },
    COMPARISONS_TIMEOUT_MS, TABLE_LISTS);
}

// A competitor's product beside one of the comparison, shown or taken off in it alone
export function changeComparisonOffer(id: number, modelId: number, offerModelId: number, isShown: boolean): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}/items/${modelId}/offers/${offerModelId}`,
    { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ isShown }) }, COMPARISONS_TIMEOUT_MS, TABLE_LISTS);
}

export async function removeFromComparison(id: number, modelId: number): Promise<void> {
  await call(`${PATH}/${id}/items/${modelId}`, { method: "DELETE" }, COMPARISONS_TIMEOUT_MS, []);
}

type RunAnswer = { run: CollectionRun | null };

// The last collection of the comparison's prices, whoever started it; null: none was
export async function fetchCollection(id: number, signal: AbortSignal): Promise<CollectionRun | null> {
  return (await call<RunAnswer>(`${PATH}/${id}/collection`, {}, COMPARISONS_TIMEOUT_MS, [], signal)).run;
}

export async function startCollection(id: number): Promise<CollectionRun | null> {
  return (await call<RunAnswer>(`${PATH}/${id}/collection`, { method: "POST" }, COMPARISONS_TIMEOUT_MS, [])).run;
}

export async function stopCollection(id: number): Promise<CollectionRun | null> {
  return (await call<RunAnswer>(`${PATH}/${id}/collection`, { method: "DELETE" }, COMPARISONS_TIMEOUT_MS, [])).run;
}
