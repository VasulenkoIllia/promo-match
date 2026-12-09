import { isoTime } from "../anda/api.js";
import type { CatalogSnapshot, FetchContext, SupplierAdapter } from "../types.js";
import { FEEDS, readFeed } from "./api.js";
import { type ArchiveSource, ARCHIVES, ArchiveReader } from "./archive.js";
import { parseDataSet } from "./dataset.js";
import { imageServerPhotoUrl } from "./images.js";
import { normalizeMacmaFeed } from "./normalize.js";

const BYTES_PER_MB = 1_048_576;
const NAMES: Record<ArchiveSource, string> = { macma: "Macma", easygifts: "Easy Gifts" };

export interface FeedUrls {
  catalog: URL;
  stock: URL;
}

// Each feed is one file, complete when it ends with its closing tag (./dataset.ts): a catalogue or stock file cut short
// or empty stops the import. The directory of the photo archive says which BILDNAME photos exist; without it the
// import stops rather than drop every photo. hasImageServer: a name the archive lacks comes from Easy Gifts' image server
// (./images.ts); its files are not checked here, a missing one fails in the embeddings.
async function fetchCatalog(source: ArchiveSource, urls: FeedUrls, context: FetchContext,
  hasImageServer: boolean): Promise<CatalogSnapshot> {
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
  if (source === "easygifts") context.log(`easygifts image server: ${hasImageServer ? "on, for the names the archive lacks" : "off"}`);
  const snapshot = normalizeMacmaFeed({
    source, feed: FEEDS[source].tag, dataSet, photoNames: new Set(index.entries.keys()), stock,
    ...(hasImageServer ? { serverPhotoUrl: imageServerPhotoUrl } : {}),
  });
  return { ...snapshot, isComplete: true };
}

function adapterOf(source: ArchiveSource, urls: FeedUrls, hasImageServer = false): SupplierAdapter {
  return {
    source: { code: source, name: NAMES[source], kind: "supplier" },
    fetchCatalog: (context) => fetchCatalog(source, urls, context, hasImageServer),
    probe: (context) => {
      context.log(`${source}: nothing to probe, two public files and one public archive`);
      return Promise.resolve();
    },
  };
}

export const macmaAdapter = (urls: FeedUrls): SupplierAdapter => adapterOf("macma", urls);
export const easygiftsAdapter = (urls: FeedUrls, hasImageServer: boolean): SupplierAdapter =>
  adapterOf("easygifts", urls, hasImageServer);
