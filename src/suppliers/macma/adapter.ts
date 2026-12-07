import { isoTime } from "../anda/api.js";
import type { CatalogSnapshot, FetchContext, SupplierAdapter } from "../types.js";
import { FEEDS, readFeed } from "./api.js";
import { type ArchiveSource, ARCHIVES, ArchiveReader } from "./archive.js";
import { parseDataSet } from "./dataset.js";
import { normalizeMacmaFeed } from "./normalize.js";

const BYTES_PER_MB = 1_048_576;
const NAMES: Record<ArchiveSource, string> = { macma: "Macma", easygifts: "Easy Gifts" };

export interface FeedUrls {
  catalog: URL;
  stock: URL;
}

// Each feed is one file, complete when it ends with its closing tag (./dataset.ts): a catalogue or stock file cut short
// or empty stops the import. The directory of the photo archive says which BILDNAME photos exist; without it the
// import stops rather than drop every photo.
async function fetchCatalog(source: ArchiveSource, urls: FeedUrls, context: FetchContext): Promise<CatalogSnapshot> {
  const feed = await readFeed(`${source} feed`, urls.catalog, context.signal);
  context.log(`${source} feed: ${(feed.bytes / BYTES_PER_MB).toFixed(1)} MB, last-modified ${feed.lastModified ?? "not sent"}`);
  const dataSet = parseDataSet(feed.xml, FEEDS[source].tag);
  const readAt = new Date().toISOString();
  const stockFile = await readFeed(`${source} stock`, urls.stock, context.signal);
  context.log(`${source} stock: ${(stockFile.bytes / BYTES_PER_MB).toFixed(1)} MB, last-modified ${stockFile.lastModified ?? "not sent"}`);
  const stock = {
    tag: FEEDS[source].stockTag, dataSet: parseDataSet(stockFile.xml, FEEDS[source].stockTag),
    updatedAt: isoTime(stockFile.lastModified), readAt,
  };
  const index = await new ArchiveReader().index(ARCHIVES[source], context.signal);
  context.log(`${source} photo archive: ${index.entries.size} entries, directory ${(index.directoryBytes / BYTES_PER_MB).toFixed(1)} MB`);
  const snapshot = normalizeMacmaFeed({
    source, feed: FEEDS[source].tag, dataSet, photoNames: new Set(index.entries.keys()), stock,
  });
  return { ...snapshot, isComplete: true };
}

function adapterOf(source: ArchiveSource, urls: FeedUrls): SupplierAdapter {
  return {
    source: { code: source, name: NAMES[source], kind: "supplier" },
    fetchCatalog: (context) => fetchCatalog(source, urls, context),
    probe: (context) => {
      context.log(`${source}: nothing to probe, two public files and one public archive`);
      return Promise.resolve();
    },
  };
}

export const macmaAdapter = (urls: FeedUrls): SupplierAdapter => adapterOf("macma", urls);
export const easygiftsAdapter = (urls: FeedUrls): SupplierAdapter => adapterOf("easygifts", urls);
