// The shared collection service (scraper-service, docs/integrations.md, «Сервіс збору»): its REST API /v1 gives what
// it collected from the competitors' public pages. Read only: the sources' list and the feed of one source, page by page
// with an opaque cursor. Runs are never asked for here: the service collects on its own schedule.
import { HttpError, request } from "../suppliers/http.js";
import { isRecord } from "../suppliers/normalize.js";
import { scrub } from "../suppliers/secrets.js";

// A source's name in the service: the server's env gives it (src/competitors/adapter.ts), the repository never does
export const SOURCE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Only these paths are ever built: a run, a cancel or the versions of a record are refused before a request
const READ_PATH = /^\/v1\/sources(\/[a-z0-9][a-z0-9_-]{0,63}\/items)?$/;
// A plain http address only on this machine (the service run locally); anywhere else the key travels over https
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
// 500 records is the service's largest page; one takes about 1 MB (2026-11-30)
export const PAGE_LIMIT = 500;
const TIMEOUT_MS = 60_000;
const MAX_BYTES = 32 * 1_048_576;
// The service answers 503 for a busy database and 429 past 10 requests a second; both are worth another try
const MAX_ATTEMPTS = 3;
// 200 pages of 500 is 100 thousand records, five times the largest feed (competitor-b, 13 584, 2026-11-30)
const MAX_PAGES = 200;
// The whole feed of a source: 28 MB for the largest (2026-11-30); more is a service gone wrong, not a bigger site
const MAX_FEED_BYTES = 512 * 1_048_576;
// The whole read of a source, well inside the import's lease of 30 minutes (src/import/lock.ts)
const READ_DEADLINE_MS = 20 * 60_000;
const MAX_ID_CHARS = 200;
const MAX_URL_CHARS = 2048;
const HTTP_OK = 200;

export class ScraperError extends Error {}

export interface ScrapedItem {
  externalId: string;
  url: string | null;
  data: Record<string, unknown>;
  // Set when a complete run of the service no longer found the page; the record keeps its last data
  missingSince: string | null;
  // When the service last read the page, ISO; null when it gives no date it could be read as
  lastSeenAt: string | null;
}

export interface ScraperRun {
  status: string;
  isComplete: boolean;
  finishedAt: string | null;
}

export interface ScraperSource {
  name: string;
  isEnabled: boolean;
  lastRun: ScraperRun | null;
}

// The address of the service: its origin, https unless it runs on this machine
export function scraperBase(value: string): URL {
  if (!URL.canParse(value)) throw new ScraperError("SCRAPER_API_URL is not an address");
  const url = new URL(value);
  const isLocal = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== "https:" && !isLocal) || url.username || url.password || url.search || url.pathname !== "/") {
    throw new ScraperError("SCRAPER_API_URL must be an https origin (http only on this machine), without a path");
  }
  return url;
}

export function scraperUrl(base: URL, path: string, query: Record<string, string> = {}): URL {
  const url = new URL(path, base);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  // Checked on the built URL, after any ".." is resolved
  if (url.origin !== base.origin || !READ_PATH.test(url.pathname)) throw new ScraperError(`${path} is not a read path`);
  return url;
}

export const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);

// The service's UTC time as ISO, so the screen never meets a date it cannot read; null for anything else
export function isoTime(value: unknown): string | null {
  const time = isText(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

// A record of a feed page; anything else in the page stops the read, as the service promises this shape for /v1
export function scrapedItem(value: unknown): ScrapedItem | null {
  if (!isRecord(value) || !isText(value.external_id) || !value.external_id || value.external_id.length > MAX_ID_CHARS
    || !isTextOrNull(value.url) || (value.url?.length ?? 0) > MAX_URL_CHARS || !isRecord(value.data)
    || !isTextOrNull(value.missing_since)) return null;
  return {
    externalId: value.external_id, url: value.url, data: value.data, missingSince: value.missing_since,
    lastSeenAt: isoTime(value.last_seen_at),
  };
}

export interface FeedPage {
  items: ScrapedItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export function feedPage(value: unknown): FeedPage {
  if (!isRecord(value) || !Array.isArray(value.items) || typeof value.has_more !== "boolean"
    || !isTextOrNull(value.next_cursor)) {
    throw new ScraperError("the feed page is not { items, has_more, next_cursor }");
  }
  if (value.items.length > PAGE_LIMIT) throw new ScraperError(`the feed page has ${value.items.length} records, over ${PAGE_LIMIT}`);
  const items = value.items.map(scrapedItem);
  const broken = items.findIndex((item) => item === null);
  if (broken !== -1) {
    throw new ScraperError(`record ${broken} of the feed page has no external_id, url, data or missing_since, or one too long`);
  }
  return { items: items.filter((item) => item !== null), hasMore: value.has_more, nextCursor: value.next_cursor };
}

// null: the source was never run; a run of another shape stops the read rather than pass for none
function scraperRun(value: unknown): ScraperRun | null {
  if (value === null || value === undefined) return null;
  // A run still going may leave finished_at out
  const finishedAt = isRecord(value) ? isoTime(value.finished_at) : null;
  if (!isRecord(value) || !isText(value.status) || typeof value.is_complete !== "boolean"
    || ((value.finished_at ?? null) !== null && finishedAt === null)) {
    throw new ScraperError("a source's last_run has no status, is_complete or finished_at");
  }
  return { status: value.status, isComplete: value.is_complete, finishedAt };
}

export function scraperSources(value: unknown): ScraperSource[] {
  if (!isRecord(value) || !Array.isArray(value.sources)) throw new ScraperError("the sources answer has no sources list");
  return value.sources.map((source) => {
    if (!isRecord(source) || !isText(source.name) || typeof source.is_enabled !== "boolean") {
      throw new ScraperError("a source of the list has no name or is_enabled");
    }
    return { name: source.name, isEnabled: source.is_enabled, lastRun: scraperRun(source.last_run) };
  });
}

// A feed page whose error says where it was met
function pageOf(value: unknown, label: string): FeedPage {
  try {
    return feedPage(value);
  } catch (error) {
    throw error instanceof ScraperError ? new ScraperError(`${label}: ${error.message}`) : error;
  }
}

export class ScraperClient {
  private readonly base: URL;
  private readonly signal: AbortSignal;
  private readonly deadline = AbortSignal.timeout(READ_DEADLINE_MS);
  private bytesRead = 0;

  constructor(
    baseUrl: string,
    private readonly apiKey: string,
    private readonly secrets: string[],
    signal: AbortSignal,
  ) {
    this.base = scraperBase(baseUrl);
    this.signal = AbortSignal.any([signal, this.deadline]);
    secrets.push(apiKey);
  }

  private async get(url: URL, label: string): Promise<unknown> {
    let answer;
    try {
      answer = await request(url, {
        method: "GET", headers: { Accept: "application/json", "X-API-Key": this.apiKey },
        timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, maxAttempts: MAX_ATTEMPTS, signal: this.signal,
      });
    } catch (error) {
      if (this.deadline.aborted) throw new ScraperError(`${label}: the read took over ${READ_DEADLINE_MS / 60_000} minutes, stopped`);
      if (!(error instanceof HttpError)) throw error;
      const retries = error.retries.length ? ` (after ${error.retries.join(", ")})` : "";
      throw new ScraperError(scrub(`${label}: ${error.message}${retries}`, this.secrets));
    }
    this.bytesRead += answer.body.length;
    if (this.bytesRead > MAX_FEED_BYTES) throw new ScraperError(`${label}: the service gave over ${MAX_FEED_BYTES} bytes, stopped`);
    if (answer.status !== HTTP_OK) {
      // The service's error has a stable code and a request id to take to its owner; the key is never in it
      const body = answer.body.toString("utf8").slice(0, 300);
      throw new ScraperError(scrub(`${label}: HTTP ${answer.status} ${body}`, this.secrets));
    }
    try {
      return JSON.parse(answer.body.toString("utf8")) as unknown;
    } catch {
      throw new ScraperError(`${label}: the answer is not JSON`);
    }
  }

  async sources(): Promise<ScraperSource[]> {
    return scraperSources(await this.get(scraperUrl(this.base, "/v1/sources"), "sources"));
  }

  // Every record of the source, from the start of its feed: a record that changed while the pages were read comes
  // twice, the later one with the newer data
  async allItems(source: string, log: (line: string) => void): Promise<ScrapedItem[]> {
    const items = new Map<string, ScrapedItem>();
    const cursors = new Set<string>();
    let cursor: string | null = null;
    let received = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const label = `${source} page ${page}`;
      const query: Record<string, string> = { limit: String(PAGE_LIMIT), ...(cursor === null ? {} : { cursor }) };
      const answer = pageOf(await this.get(scraperUrl(this.base, `/v1/sources/${source}/items`, query), label), label);
      received += answer.items.length;
      for (const item of answer.items) items.set(item.externalId, item);
      if (!answer.hasMore) {
        // Received over unique: records that changed while the pages were read, or pages the cursor gave twice
        log(`${source}: ${items.size} records (${received} received) in ${page} pages of the collection service`);
        return [...items.values()];
      }
      if (answer.nextCursor === null || cursors.has(answer.nextCursor)) {
        throw new ScraperError(`${label}: more records promised without a new cursor`);
      }
      cursors.add(answer.nextCursor);
      cursor = answer.nextCursor;
    }
    throw new ScraperError(`${source}: more than ${MAX_PAGES} pages, stopped`);
  }
}
