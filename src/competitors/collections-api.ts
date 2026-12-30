// The collection service's prices on request (docs/integrations.md, «Збір цін на запит», owner's decision 2026-12-23):
// asks for one product's price grid and reads the order and its snapshot, of any source of this key. Apart from the import's client
// (src/competitors/scraper-api.ts), which only reads the feeds and may take minutes: this one answers a screen, so every
// call is short and made once. An order is retried by the next read with the same key (src/competitors/price-orders.ts).
// Every order visits the competitor's site. Runs, cancels and the sources' settings stay out of reach.
import { HttpError, pause, request } from "../suppliers/http.js";
import { isRecord } from "../suppliers/normalize.js";
import { scrub } from "../suppliers/secrets.js";
import { GridTooLarge } from "./price-grid.js";
import { isoTime, isText, ScraperError, scraperBase } from "./scraper-api.js";

const ORDERS_PATH = "/v1/collections";
const READ_PATH = /^\/v1\/(?:sources|collections\/[1-9]\d{0,9}|snapshots\/[1-9]\d{0,9})$/;
const PRICE_GRID = "price_grid";
// The axis that names the technique and the colours together, by the site's names (product_model.printing.colorOptions)
const PRINT_OPTION_AXIS = "print_option";
// The service answers within 10 s or says 503
const TIMEOUT_MS = 12_000;
// Of megabytes; with the read of the order before it still within what the screen waits (web-erp/src/core/prices-api.ts)
const SNAPSHOT_TIMEOUT_MS = 25_000;
// A cell is some 400 to 700 bytes: a usual grid is under 1 MB, the largest one (src/competitors/price-grid.ts) some 18
const MAX_BYTES = 32 * 1_048_576;
const MAX_LOGGED_CHARS = 300;
// Between the starts of two calls, whoever asks: 5 a second at most, half of what the proxy before the service lets
// through from this server's address. The other half is the import's, a process of its own
export const CALL_GAP_MS = 200;
const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const SERVER_ERROR = 500;
// A 5xx that the same request would bring again
const STORED_DATA_INVALID = "stored_data_invalid";

// The service refused, and the same request would be refused again. code is its own, or a detail's type for a target
// that will not do (item_not_found, source_disabled); its request id is in the message, for the log
export class CollectionRefused extends ScraperError {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

// Cut off, too busy, or down: worth asking again with the same key
export class CollectionUnavailable extends ScraperError {}

export interface PriceOrderRequest {
  idempotencyKey: string;
  modelId: number;
  // The product as the service has it: its source and external_id
  source: string;
  externalId: string;
  quantities: number[];
  isSiteQuantities: boolean;
  // Empty: every kind of printing
  printOptions: string[];
  maxAgeSeconds: number;
}

export interface CollectionProgress {
  done: number;
  // 0: not known yet
  expected: number;
  isExpectedFinal: boolean;
}

export interface Collection {
  id: number;
  // Over once this is set, whatever the state says: a state of a newer service counts as going on
  finishedAt: string | null;
  isCollecting: boolean;
  progress: CollectionProgress;
  estimatedFinishAt: string | null;
  // Why it waits: queue, worker, cooldown, or a reason of a newer service
  waiting: { reason: string; resumeAfter: string | null } | null;
  snapshotId: number | null;
  errorCode: string | null;
  // The service's words for the code, for the log
  errorMessage: string | null;
}

export interface Snapshot {
  id: number;
  source: string;
  externalId: string;
  collectedAt: string;
  isComplete: boolean;
  // As it came: src/competitors/price-grid.ts reads it
  grid: unknown;
}

const isId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 2_147_483_647;
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

export function orderBody(order: PriceOrderRequest): Record<string, unknown> {
  const { quantities, isSiteQuantities, printOptions, source, externalId, maxAgeSeconds, modelId } = order;
  return {
    kind: PRICE_GRID,
    price_grid: { quantities, site_quantities: isSiteQuantities },
    targets: [{
      source, external_id: externalId,
      ...(printOptions.length ? { price_grid: { axes: { [PRINT_OPTION_AXIS]: printOptions } } } : {}),
    }],
    max_age_seconds: maxAgeSeconds,
    client_ref: `model-${modelId}`,
  };
}

function progressOf(value: unknown): CollectionProgress {
  if (!isRecord(value) || !isCount(value.units_done) || !isCount(value.units_expected)) {
    throw new ScraperError("the order's target has no progress");
  }
  return { done: value.units_done, expected: value.units_expected, isExpectedFinal: value.units_expected_is_final === true };
}

function waitingOf(value: unknown): Collection["waiting"] {
  return isRecord(value) && typeof value.reason === "string"
    ? { reason: value.reason, resumeAfter: isoTime(value.resume_after) } : null;
}

// An order of ours has one target, so the order is over with it
export function collectionOf(value: unknown): Collection {
  const target: unknown = isRecord(value) && Array.isArray(value.targets) ? value.targets[0] : undefined;
  if (!isRecord(value) || !isId(value.id) || !isRecord(target)) throw new ScraperError("the order has no id or target");
  const finishedAt = isoTime(value.finished_at);
  const error = isRecord(target.error) ? target.error : {};
  if ((value.finished_at ?? null) !== null && finishedAt === null) throw new ScraperError("the order's finished_at is not a time");
  return {
    id: value.id,
    finishedAt,
    isCollecting: target.state === "collecting",
    progress: progressOf(target.progress),
    estimatedFinishAt: isoTime(target.estimated_finish_at),
    waiting: waitingOf(target.waiting),
    snapshotId: isId(target.snapshot_id) ? target.snapshot_id : null,
    errorCode: isText(error.code) ? error.code : null,
    errorMessage: isText(error.message) ? error.message.slice(0, MAX_LOGGED_CHARS) : null,
  };
}

export function snapshotOf(value: unknown): Snapshot {
  const collectedAt = isRecord(value) ? isoTime(value.collected_at) : null;
  if (!isRecord(value) || value.kind !== PRICE_GRID || !isId(value.id) || typeof value.source !== "string"
    || typeof value.external_id !== "string" || collectedAt === null || typeof value.is_complete !== "boolean" || !isRecord(value.price_grid)) {
    throw new ScraperError("the snapshot is not a price grid with its id, source, external_id, collected_at and is_complete");
  }
  return {
    id: value.id, source: value.source, externalId: value.external_id, collectedAt, isComplete: value.is_complete, grid: value.price_grid,
  };
}

// The sources whose prices the service collects on request now
export function onDemandSources(value: unknown): Set<string> {
  if (!isRecord(value) || !Array.isArray(value.sources)) throw new ScraperError("the sources answer has no sources list");
  return new Set(value.sources.flatMap((source: unknown) => (isRecord(source) && isText(source.name) && source.is_enabled === true
    && Array.isArray(source.on_demand) && source.on_demand.includes(PRICE_GRID) ? [source.name] : [])));
}

// The service's error by its stable code; for a target that will not do, the first detail's type says what is wrong.
// null: a body that is not the service's (the proxy's own 429 or 502)
export function errorCodeOf(body: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  const error = isRecord(value) ? value.error : undefined;
  if (!isRecord(error) || typeof error.code !== "string") return null;
  const detail: unknown = Array.isArray(error.details) ? error.details[0] : undefined;
  return error.code === "invalid_request" && isRecord(detail) && typeof detail.type === "string" ? detail.type : error.code;
}

// Whether the same request may be answered later
const isPassing = (status: number, code: string): boolean => status >= SERVER_ERROR && code !== STORED_DATA_INVALID;

export class CollectionsClient {
  private readonly base: URL;
  // When the next call may start, by performance.now()
  private nextCallMs = 0;

  // signal: the app is closing, a call under way ends with it
  constructor(baseUrl: string, private readonly apiKey: string, private readonly signal?: AbortSignal) {
    this.base = scraperBase(baseUrl);
  }

  private async waitTurn(): Promise<void> {
    const nowMs = performance.now();
    const turnMs = Math.max(nowMs, this.nextCallMs);
    this.nextCallMs = turnMs + CALL_GAP_MS;
    if (turnMs > nowMs) await pause(turnMs - nowMs, this.signal);
  }

  private async call(method: "GET" | "POST", path: string, extra: { headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}):
    Promise<unknown> {
    const url = new URL(path, this.base);
    const isAllowed = method === "POST" ? url.pathname === ORDERS_PATH : READ_PATH.test(url.pathname);
    if (url.origin !== this.base.origin || !isAllowed) throw new ScraperError(`${method} ${path} is not a path of the prices on request`);
    let answer;
    try {
      await this.waitTurn();
      this.signal?.throwIfAborted();
      answer = await request(url, {
        method, headers: { Accept: "application/json", "X-API-Key": this.apiKey, ...extra.headers }, body: extra.body,
        timeoutMs: extra.timeoutMs ?? TIMEOUT_MS, maxBytes: MAX_BYTES, maxAttempts: 1, signal: this.signal,
      });
    } catch (error) {
      if (this.signal?.aborted) throw new CollectionUnavailable(`${method} ${path}: the app is closing`);
      if (!(error instanceof HttpError)) throw error;
      if (error.isTooLarge) throw new GridTooLarge(`${method} ${path}: ${error.message}`);
      throw new CollectionUnavailable(scrub(`${method} ${path}: ${error.message}`, [this.apiKey]));
    }
    const body = answer.body.toString("utf8");
    if (answer.status !== HTTP_OK && answer.status !== HTTP_ACCEPTED) {
      const code = errorCodeOf(body);
      // Its message and request id, to take to the service's owner; the key is never in it, and scrubbed all the same
      const line = scrub(`${method} ${path}: HTTP ${answer.status} ${body.slice(0, MAX_LOGGED_CHARS)}`, [this.apiKey]);
      // Without a code it is not the service's: the proxy before it answers a bare 404 while the service's container is
      // replaced, and 429 to a burst. An order the service goes on with must not end by that
      if (code === null || isPassing(answer.status, code)) throw new CollectionUnavailable(line);
      throw new CollectionRefused(code, line);
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      // A page of something before the service, as an answer without its code
      throw new CollectionUnavailable(`${method} ${path}: the answer is not JSON`);
    }
  }

  async onDemandSources(): Promise<Set<string>> {
    return onDemandSources(await this.call("GET", "/v1/sources"));
  }

  // The same key and body again answer with the order made the first time
  async order(order: PriceOrderRequest): Promise<Collection> {
    return collectionOf(await this.call("POST", ORDERS_PATH, {
      headers: { "Content-Type": "application/json", "Idempotency-Key": order.idempotencyKey },
      body: JSON.stringify(orderBody(order)),
    }));
  }

  async collection(id: number): Promise<Collection> {
    return collectionOf(await this.call("GET", `${ORDERS_PATH}/${id}`));
  }

  async snapshot(id: number): Promise<Snapshot> {
    return snapshotOf(await this.call("GET", `/v1/snapshots/${id}`, { timeoutMs: SNAPSHOT_TIMEOUT_MS }));
  }
}
