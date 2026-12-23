// A competitor's prices collected on request (src/competitors/price-routes.ts, docs/integrations.md, «Збір цін на
// запит»): the shapes copied from src/competitors/price-orders.ts and price-grid.ts rather than imported.
import { ApiError, call, JSON_HEADERS } from "./api";

// The server itself waits up to 12 s for the collection service, a finished order takes two of its calls
const PRICES_TIMEOUT_MS = 40_000;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;

export interface PriceForm {
  quantitySteps: number[];
  minQuantity: number | null;
  printOptions: string[];
}

export interface AskedScope {
  quantities: number[];
  isSiteQuantities: boolean;
  // Empty: every kind of printing
  printOptions: string[];
}

export interface PriceRequest extends AskedScope {
  // A new collection whatever was collected a moment ago
  isRenewed?: boolean;
}

export interface PriceOrder {
  phase: "sending" | "silent" | "queued" | "collecting";
  done: number;
  // 0: not known yet
  expected: number;
  isExpectedFinal: boolean;
  estimatedFinishAt: string | null;
  waiting: { reason: string; resumeAfter: string | null } | null;
  asked: AskedScope;
  createdAt: string;
}

export type PriceTableCell = { unitPrice: string; total: string } | { reason: string };

export interface PriceTable {
  quantities: number[];
  rows: { labels: string[]; repeat: number; cells: (PriceTableCell | null)[] }[];
}

export interface CollectedPrices {
  collectedAt: string;
  isComplete: boolean;
  isReused: boolean;
  currency: string;
  isVatIncluded: boolean;
  // What the snapshot holds, which may be more than was asked
  scope: { quantities: number[]; isSiteQuantities: boolean; variants: string[] };
  table: PriceTable;
}

export interface ProductPrices {
  canCollect: boolean;
  form: PriceForm;
  order: PriceOrder | null;
  failure: { code: string; finishedAt: string } | null;
  prices: CollectedPrices | null;
}

// The answer was lost, on the way or in the proxy (502, 504), so the server may have taken the order all the same
export function isAnswerLost(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  const { failure } = error;
  return failure.kind === "status" ? failure.status >= SERVER_ERROR : failure.kind !== "limited";
}

const pathOf = (modelId: number) => `/api/catalog/models/${modelId}/prices`;

// null: a product whose prices are not collected on request. The app says so itself; a bare 404 is the proxy's while the
// app's container is replaced, and is an error to read again after
export async function fetchProductPrices(modelId: number, signal: AbortSignal): Promise<ProductPrices | null> {
  try {
    return await call<ProductPrices>(pathOf(modelId), {}, PRICES_TIMEOUT_MS, [], signal);
  } catch (error) {
    if (error instanceof ApiError && error.failure.kind === "status" && error.failure.status === NOT_FOUND
      && error.failure.detail !== null) return null;
    throw error;
  }
}

export function orderPrices(modelId: number, request: PriceRequest): Promise<ProductPrices> {
  return call<ProductPrices>(pathOf(modelId), {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify(request),
  }, PRICES_TIMEOUT_MS, []);
}
