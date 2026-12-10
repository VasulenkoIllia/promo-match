import { isoTime } from "../anda/api.js";
import { FeedError } from "../errors.js";
import type { CatalogSnapshot, FetchContext, SupplierAdapter } from "../types.js";
import { describeFeed, type FeedFile, PRODUCT_FEEDS, readFeed, type TokenFeedUrls } from "./api.js";
import { normalizePfconcept } from "./normalize.js";
import { FEED_PATHS, germanOf, pricesOf, printCodeOf, productOf, stockOf } from "./records.js";
import { parseFeed, type ParsedFeed, type XmlElement } from "./xml.js";

const MS_PER_HOUR = 3_600_000;
const ISO_DATE_LENGTH = 10;
// A file older than this is reported: PF Concept rebuilds the product feeds daily, the stock twice a day and the prices
// weekly on Saturday (docs/integrations.md), so an older one means their export stalled
const MAX_FILE_AGE_HOURS = { products: 72, prices: 8 * 24, stock: 24, printPrices: 8 * 24 };

type FeedName = keyof typeof MAX_FILE_AGE_HOURS;

function staleWarning(label: string, feed: FeedName, lastModified: string | null): string[] {
  const modifiedMs = lastModified ? Date.parse(lastModified) : Number.NaN;
  if (Number.isNaN(modifiedMs)) return [`${label} file has no readable last-modified, its age is unknown`];
  const ageHours = Math.floor((Date.now() - modifiedMs) / MS_PER_HOUR);
  return ageHours <= MAX_FILE_AGE_HOURS[feed] ? [] : [`${label} file is ${ageHours} h old`];
}

interface Read<T> {
  feed: ParsedFeed<T>;
  file: Omit<FeedFile, "xml">;
  warnings: string[];
}

// One feed read and parsed at a time, so only one XML text is held: each file is complete when it ends with its root's
// closing tag (./xml.ts), so a catalogue read without an error is a complete one
async function readParsed<T>(label: string, feed: FeedName, url: URL, map: (element: XmlElement) => T,
  context: FetchContext): Promise<Read<T>> {
  context.signal.throwIfAborted();
  const { xml, ...file } = await readFeed(label, url, context.secrets, context.signal);
  context.log(describeFeed(label, { xml, ...file }));
  return { feed: parseFeed(xml, label, FEED_PATHS[feed], map), file, warnings: staleWarning(label, feed, file.lastModified) };
}

// The two product feeds have one address pattern: a file of the wrong language would put its texts under another
function checkLanguage(read: Read<unknown>, label: string, language: string): void {
  const found = read.feed.header.productfeed?.language;
  if (found !== language) throw new FeedError(`${label}: language ${found ?? "not given"}, not ${language}`);
}

async function fetchCatalog(urls: TokenFeedUrls, context: FetchContext): Promise<CatalogSnapshot> {
  context.secrets.push(urls.prices.token, urls.printPrices.token, urls.stock.token);
  const products = await readParsed("pfconcept products en", "products", PRODUCT_FEEDS.en, productOf, context);
  checkLanguage(products, "pfconcept products en", "EN");
  const productsDe = await readParsed("pfconcept products de", "products", PRODUCT_FEEDS.de, germanOf, context);
  checkLanguage(productsDe, "pfconcept products de", "DE");
  const prices = await readParsed("pfconcept prices", "prices", urls.prices.url, pricesOf, context);
  const stock = await readParsed("pfconcept stock", "stock", urls.stock.url, stockOf, context);
  const printPrices = await readParsed("pfconcept print prices", "printPrices", urls.printPrices.url, printCodeOf, context);
  const snapshot = normalizePfconcept({
    products: products.feed.records, productsDe: productsDe.feed.records, prices: prices.feed.records.flat(),
    stock: stock.feed.records.flat(), printCodes: printPrices.feed.records,
    stockUpdatedAt: isoTime(stock.file.lastModified), today: new Date().toISOString().slice(0, ISO_DATE_LENGTH),
  });
  const stale = [products, productsDe, prices, stock, printPrices].flatMap((read: Read<unknown>) => read.warnings);
  return { ...snapshot, warnings: [...snapshot.warnings, ...stale], isComplete: true };
}

// Whether the token feeds answer: one GET of the smallest (0.3 MB), its codes counted
async function probe(urls: TokenFeedUrls, context: FetchContext): Promise<void> {
  context.secrets.push(urls.prices.token, urls.printPrices.token, urls.stock.token);
  const read = await readParsed("pfconcept print prices", "printPrices", urls.printPrices.url, printCodeOf, context);
  context.log(`pfconcept print prices: ${read.feed.records.length} codes, the token feeds answer`);
}

export function pfconceptAdapter(urls: TokenFeedUrls): SupplierAdapter {
  return {
    source: { code: "pfconcept", name: "PF Concept", kind: "supplier" },
    fetchCatalog: (context) => fetchCatalog(urls, context),
    probe: (context) => probe(urls, context),
  };
}
