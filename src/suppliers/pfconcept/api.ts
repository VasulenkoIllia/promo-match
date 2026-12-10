// The XML feeds of PF Concept (docs/integrations.md, «PF Concept XML»): files on https://www.pfconcept.com/portal/datafeed/,
// no login. The product feeds in English and German are public and fixed here. Prices, print prices and stock carry the
// client's token in the file name, so their addresses come from .env (TOKEN_FEED_VARIABLES) and are secrets: the token
// is checked to be only that, goes to the run's secrets and is never logged. PF Concept gave http:// addresses; they
// are read over https, which answers the same (2026-12-10). Read only, these feeds alone.
import { ConfigError } from "../../config.js";
import { HttpError, request } from "../http.js";
import { scrub } from "../secrets.js";

const ORIGIN = "https://www.pfconcept.com";
const HOST = "www.pfconcept.com";
const DIRECTORY = "/portal/datafeed/";

export const PRODUCT_FEEDS = {
  en: new URL(`${DIRECTORY}productfeed_en_v3.xml`, ORIGIN),
  de: new URL(`${DIRECTORY}productfeed_de_v3.xml`, ORIGIN),
} as const;

export const TOKEN_FEED_VARIABLES = {
  prices: "PFCONCEPT_PRICE_FEED_URL",
  printPrices: "PFCONCEPT_PRINTPRICE_FEED_URL",
  stock: "PFCONCEPT_STOCK_FEED_URL",
} as const;
type TokenFeed = keyof typeof TOKEN_FEED_VARIABLES;

// The file name before the token: pricefeed_<token>_v3.xml
const FILE_PREFIXES: Record<TokenFeed, string> = { prices: "pricefeed", printPrices: "printpricefeed", stock: "stockfeed" };
// Letters, digits and underscores: nothing in it may change the address. 8 at least, as a shorter value is not scrubbed
// from the logs (../secrets.ts) and is no token of PF Concept's (32 hex digits and underscores)
const TOKEN = "[A-Za-z0-9_]{8,}";

interface TokenFeedUrl {
  url: URL;
  token: string;
}

export type TokenFeedUrls = Record<TokenFeed, TokenFeedUrl>;

// The address of a token feed from its variable: PF Concept's host and folder, the file of that feed, nothing else.
// The message never quotes the value, which holds the token.
export function tokenFeedUrl(feed: TokenFeed, value: string): TokenFeedUrl {
  const name = TOKEN_FEED_VARIABLES[feed];
  const prefix = FILE_PREFIXES[feed];
  const problem = new ConfigError(`${name} must be ${ORIGIN}${DIRECTORY}${prefix}_<token>_v3.xml (http or https)`);
  if (!URL.canParse(value)) throw problem;
  const url = new URL(value);
  const file = new RegExp(`^${DIRECTORY}${prefix}_(${TOKEN})_v3\\.xml$`).exec(url.pathname);
  const isPlain = !url.username && !url.password && !url.search && !url.hash && !url.port;
  if (!["http:", "https:"].includes(url.protocol) || url.hostname !== HOST || !isPlain || !file?.[1]) throw problem;
  url.protocol = "https:";
  return { url, token: file[1] };
}

const BYTES_PER_MB = 1_048_576;
// 107 MB each product feed on 2026-12-10 (2.9 MB gzip on the wire, fetch unpacks it), prices 12, stock 6
const MAX_BYTES = 300 * BYTES_PER_MB;
const TIMEOUT_MS = 180_000;
const MAX_ATTEMPTS = 3;
const HTTP_OK = 200;

class PfconceptError extends Error {}

export interface FeedFile {
  xml: string;
  bytes: number;
  lastModified: string | null;
}

// label: what the errors call the file ("pfconcept prices"); tokens: scrubbed from the error, which may quote the address
export async function readFeed(label: string, url: URL, tokens: readonly string[], signal: AbortSignal): Promise<FeedFile> {
  let answer;
  try {
    answer = await request(url, {
      method: "GET", headers: { Accept: "application/xml" }, timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES,
      maxAttempts: MAX_ATTEMPTS, signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const retries = error instanceof HttpError && error.retries.length ? ` (after ${error.retries.join(", ")})` : "";
    const message = error instanceof Error ? error.message : String(error);
    throw new PfconceptError(scrub(`${label}: ${message}${retries}`, tokens));
  }
  if (answer.status !== HTTP_OK) throw new PfconceptError(`${label}: HTTP ${answer.status}`);
  return { xml: answer.body.toString("utf8"), bytes: answer.body.length, lastModified: answer.headers["last-modified"] ?? null };
}

export function describeFeed(label: string, file: FeedFile): string {
  return `${label}: ${(file.bytes / BYTES_PER_MB).toFixed(1)} MB, last-modified ${file.lastModified ?? "not sent"}`;
}
