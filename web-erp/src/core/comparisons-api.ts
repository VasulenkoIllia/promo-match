// «Порівняння цін» (src/price-comparisons/routes.ts, docs/integrations.md, «Порівняння цін»): the shapes copied from
// src/price-comparisons/store.ts, table.ts and quantity-price.ts rather than imported. No paid call and no visit to a
// competitor's site: the prices are the daily ones.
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

export interface ComparisonOffer extends MatchedModel {
  pageUrl: string | null;
  priceTerms: PriceTerms | null;
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  collectedAt: string | null;
  // One for each of the comparison's quantities, in their order
  prices: QuantityPrice[];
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
  // null: the row is of a competitor's product with no supplier's model, or with several
  purchase: Purchase | null;
  offers: ComparisonOffer[];
}

export interface ComparisonTable {
  id: number;
  name: string;
  // Ascending
  quantities: number[];
  // Empty: every one
  competitors: string[];
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  sources: { code: string; name: string }[];
  rows: ComparisonRow[];
}

export interface ComparisonChange {
  name?: string;
  quantities?: number[];
  competitors?: string[];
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

const TABLE_LISTS = ["quantities", "competitors", "sources", "rows"];

export function fetchComparison(id: number, signal: AbortSignal): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}`, {}, COMPARISONS_TIMEOUT_MS, TABLE_LISTS, signal);
}

export function changeComparison(id: number, change: ComparisonChange): Promise<ComparisonTable> {
  return call<ComparisonTable>(`${PATH}/${id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(change) },
    COMPARISONS_TIMEOUT_MS, TABLE_LISTS);
}

export function addToComparison(id: number, modelId: number): Promise<AddedItem> {
  return call<AddedItem>(`${PATH}/${id}/items/${modelId}`, { method: "PUT" }, COMPARISONS_TIMEOUT_MS, []);
}

export async function removeFromComparison(id: number, modelId: number): Promise<void> {
  await call(`${PATH}/${id}/items/${modelId}`, { method: "DELETE" }, COMPARISONS_TIMEOUT_MS, []);
}
