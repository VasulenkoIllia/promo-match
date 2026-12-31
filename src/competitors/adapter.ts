// A competitor as the import sees it (docs/integrations.md, «Конкуренти»): the same contract as a supplier, but the
// catalogue is the collection service's feed of the source, not the site. The repository is public, so a competitor has
// a neutral code here (decision 2026-11-12), and what it is called, its source in the service and whether the night reads
// it are settings of the database (src/competitors/settings.ts). The service's address and key are the server's env.
import { ConfigError, required } from "../config.js";
import type { Checks } from "../suppliers/checks.js";
import type { CatalogSnapshot, FetchContext, ModelInput, NormalizedCatalog, SupplierAdapter } from "../suppliers/types.js";
import { competitorAModel } from "./competitor-a.js";
import { competitorBModel } from "./competitor-b.js";
import { competitorCModel } from "./competitor-c.js";
import { competitorDModel } from "./competitor-d.js";
import { competitorEModel } from "./competitor-e.js";
import { competitorFModel } from "./competitor-f.js";
import { competitorGModel } from "./competitor-g.js";
import { normalizeItems } from "./normalize.js";
import { type ScrapedItem, ScraperClient, ScraperError, type ScraperSource, SOURCE_NAME } from "./scraper-api.js";
import { type CompetitorSettings, type CompetitorSettingsMap, envName, settingsOf } from "./settings.js";
import { COMPETITOR_CODES, type CompetitorCode, envPrefix } from "./supplier-codes.js";

const COMPETITORS: Record<CompetitorCode, (item: ScrapedItem, checks: Checks) => ModelInput | null> = {
  "competitor-a": competitorAModel,
  "competitor-b": competitorBModel,
  "competitor-c": competitorCModel,
  "competitor-d": competitorDModel,
  "competitor-e": competitorEModel,
  "competitor-f": competitorFModel,
  "competitor-g": competitorGModel,
};
// Below this share of the live records read as products, the records' shape has changed under the parser: a complete
// import would mark the rest inactive, so the run marks nothing
const MIN_READ_SHARE = 0.8;
// The service collects weekly (decision 2026-11-30); a last run older than this is a service that stopped
const STALE_RUN_DAYS = 14;
const DAY_MS = 86_400_000;
// A run still going leaves the records of the one before, which is no warning
const SOUND_RUN_STATUSES = new Set(["succeeded", "running"]);

function sourceLine(source: ScraperSource): string {
  const run = source.lastRun;
  const last = run ? `last run ${run.status}, ${run.isComplete ? "complete" : "not complete"}, ended ${run.finishedAt ?? "-"}`
    : "never run";
  return `${source.name}: ${source.isEnabled ? "enabled" : "disabled by the service's owner"}, ${last}`;
}

// What in the service's state of the source leaves its records older than a weekly collection would. The import goes on:
// each product keeps the date the service last saw it, and the screen shows the price as of then. A run that did not
// reach every page is no warning either, for the same reason.
export function sourceWarnings(source: ScraperSource, now: Date): string[] {
  const run = source.lastRun;
  if (!run) return ["the collection service never ran the source"];
  const finished = run.finishedAt === null ? Number.NaN : Date.parse(run.finishedAt);
  return [
    ...(source.isEnabled ? [] : ["the service's owner disabled the source, its records are not renewed"]),
    ...(SOUND_RUN_STATUSES.has(run.status) ? [] : [`the service's last run of the source ${run.status}`]),
    ...(now.getTime() - finished > STALE_RUN_DAYS * DAY_MS ? [`the service's last run ended over ${STALE_RUN_DAYS} days ago`] : []),
  ];
}

// The snapshot of a feed read to its end: complete, unless the feed has nothing live or the parser read too few of it
export function feedSnapshot(catalog: NormalizedCatalog, warnings: string[]): CatalogSnapshot {
  const live = catalog.raw.length;
  const all = [...catalog.warnings, ...warnings];
  const doubt = !live ? "the collection service has no live record of the source"
    : catalog.models.length < live * MIN_READ_SHARE ? `${catalog.models.length} products read of ${live} live records` : null;
  return doubt === null ? { ...catalog, warnings: all, isComplete: true }
    : { ...catalog, warnings: [...all, doubt], isComplete: false };
}

export interface ScraperAccess {
  baseUrl: string;
  apiKey: string;
  serviceSource: string;
}

// Read when the competitor's run starts, so a key missing stops that competitor and not the night's suppliers. For its
// records and for its photos (src/suppliers/registry.ts, photoFetchFor)
export function scraperAccess(code: CompetitorCode, { serviceSource, isInDatabase }: CompetitorSettings): ScraperAccess {
  const baseUrl = process.env.SCRAPER_API_URL;
  if (!baseUrl) throw new ConfigError("SCRAPER_API_URL is not set (see .env.example)");
  if (!serviceSource || !SOURCE_NAME.test(serviceSource)) {
    throw new ConfigError(serviceSource && !isInDatabase ? `${envPrefix(code)}_SOURCE is no source name of the collection service`
      : `${code} has no source name of the collection service: set it with competitors:settings`);
  }
  return { baseUrl, apiKey: required("SCRAPER_API_KEY"), serviceSource };
}

export interface PricesAccess {
  baseUrl: string;
  apiKey: string;
}

// What the app asks the service's prices on request with (src/server.ts)
export function pricesAccess(env: NodeJS.ProcessEnv = process.env): PricesAccess {
  if (!env.SCRAPER_API_URL) throw new ConfigError("SCRAPER_API_URL is not set (see .env.example)");
  if (!env.SCRAPER_API_KEY) throw new ConfigError("SCRAPER_API_KEY is not set (see .env.example)");
  return { baseUrl: env.SCRAPER_API_URL, apiKey: env.SCRAPER_API_KEY };
}

async function fetchCatalog(code: CompetitorCode, settings: CompetitorSettings, context: FetchContext): Promise<CatalogSnapshot> {
  const { baseUrl, apiKey, serviceSource } = scraperAccess(code, settings);
  const client = new ScraperClient(baseUrl, apiKey, context.secrets, context.signal);
  const source = (await client.sources()).find((each) => each.name === serviceSource);
  if (!source) throw new ScraperError(`${code}: the collection service has no source of the name in its settings for this key`);
  context.log(`${code}: ${sourceLine(source)}`);
  const items = await client.allItems(serviceSource, context.log);
  // The import prints the snapshot's warnings and keeps them with the run
  return feedSnapshot(normalizeItems(items, COMPETITORS[code]), sourceWarnings(source, new Date()));
}

export function competitorAdapter(code: CompetitorCode, settings: CompetitorSettings): SupplierAdapter {
  return {
    // One set up in the database is named there (source.name), and the import leaves that name alone
    source: { code, name: envName(code) ?? code, kind: "competitor", isNameKept: settings.isInDatabase },
    fetchCatalog: (context) => fetchCatalog(code, settings, context),
    // The service's state of every source of this key: whether it is enabled and how its last run ended
    probe: async (context) => {
      const { baseUrl, apiKey } = scraperAccess(code, settings);
      const client = new ScraperClient(baseUrl, apiKey, context.secrets, context.signal);
      for (const source of await client.sources()) context.log(sourceLine(source));
    },
  };
}

// The competitors of a run without --only: each one due at this hour (src/worker.ts) whose nightly import is on, once a
// day while the service's address is set (a read of a feed is about 30 requests, the service collects weekly), with a
// line on the rest; an hour with none due says nothing
export function nightlyCompetitors(settings: CompetitorSettingsMap, log: (line: string) => void,
  isDue: (code: CompetitorCode) => boolean): SupplierAdapter[] {
  const due = COMPETITOR_CODES.filter(isDue);
  if (!due.length) return [];
  if (!process.env.SCRAPER_API_URL) {
    log("competitors: SCRAPER_API_URL is not set, none read");
    return [];
  }
  const codes = due.filter((code) => {
    const { serviceSource, isImportOn } = settingsOf(code, settings);
    if (serviceSource === null) log(`${code}: no source of the collection service is set, not read`);
    else if (!isImportOn) log(`${code}: its nightly import is off, not read without --only ${code}`);
    return serviceSource !== null && isImportOn;
  });
  log(`competitors: ${codes.join(", ") || "none"}`);
  return codes.map((code) => competitorAdapter(code, settingsOf(code, settings)));
}
