// A competitor's prices collected on request (src/competitors/price-routes.ts, docs/integrations.md, «Збір цін на
// запит»): the shapes copied from src/competitors/price-orders.ts and price-grid.ts rather than imported.
import { ApiError, call, JSON_HEADERS } from "./api";

// The server itself waits up to 12 s for the collection service, a finished order takes two of its calls
const PRICES_TIMEOUT_MS = 40_000;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;

export interface PriceForm {
  // Empty: the site's scale is not known, or is too long to tick
  quantitySteps: number[];
  minQuantity: number | null;
  // Empty: the kind of printing cannot be picked
  printOptions: string[];
  // How long a collection of the site takes
  pace: "quick" | "minutes" | "long";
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

interface RunPrice {
  unitPrice: string;
  total: string;
}

// online: the same run less the competitor's discount on an order placed online
export type PriceTableCell = (RunPrice & { online?: RunPrice }) | { reason: string };

export interface PriceTable {
  quantities: number[];
  // The site's choices; a row names its own on each, null where the axis does not apply to it
  axes: { type: string; label: string }[];
  rows: { names: (string | null)[]; repeat: number; cells: (PriceTableCell | null)[] }[];
}

export interface CollectedPrices {
  collectedAt: string;
  isComplete: boolean;
  isReused: boolean;
  // Why it is not whole; null: it is
  gap: "unread" | "unread-or-more" | "left-out" | "unconfirmed" | null;
  currency: string;
  isVatIncluded: boolean;
  // What a price holds beside the product (src/competitors/price-sites.ts); null: the grid does not say
  terms: "all-in" | "no-delivery" | "options-delivered" | "unprinted" | "printed-setup-unknown" | null;
  // Of the second prices of the table; null: the competitor gives no such discount
  onlinePercent: number | null;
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

// null: not a competitor's product. The app says so itself; a bare 404 is the proxy's while the
// app's container is replaced, and is an error to read again after.
// shown: what the screen has. While its order goes on the server leaves the prices out, a table of up to megabytes, and
// the ones on screen stay the very same object
export async function fetchProductPrices(modelId: number, signal: AbortSignal, shown: ProductPrices | null = null): Promise<ProductPrices | null> {
  const following = shown?.order ? `?following=${encodeURIComponent(shown.order.createdAt)}` : "";
  try {
    const read = await call<Omit<ProductPrices, "prices"> & Partial<ProductPrices>>(`${pathOf(modelId)}${following}`, {}, PRICES_TIMEOUT_MS, [], signal);
    return { ...read, prices: read.prices === undefined ? shown?.prices ?? null : read.prices };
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
