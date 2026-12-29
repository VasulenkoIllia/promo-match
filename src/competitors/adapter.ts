// A competitor as the import sees it (docs/integrations.md, «Конкуренти»): the same contract as a supplier, but the
// catalogue is the collection service's feed of the source, not the site. The repository is public, so a competitor has
// a neutral code here and the server's env names it (decision 2026-11-12): COMPETITOR_A_SOURCE is its source in the
// service, COMPETITOR_A_NAME what the screen calls it. The import reads a competitor while SCRAPER_API_URL and its
// source are set; a run of the embeddings without --only takes it while COMPETITOR_A_NIGHTLY_EMBED is on.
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

export interface CompetitorEnv {
  // The source's name in the collection service; undefined: this competitor is not read
  serviceSource: string | undefined;
  // What the screen calls it; the code when the env gives no name
  name: string;
}

export function competitorEnv(code: CompetitorCode, env: NodeJS.ProcessEnv = process.env): CompetitorEnv {
  const prefix = envPrefix(code);
  return { serviceSource: env[`${prefix}_SOURCE`] || undefined, name: env[`${prefix}_NAME`] || code };
}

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

interface ScraperAccess {
  baseUrl: string;
  apiKey: string;
  serviceSource: string;
}

// Read when the competitor's run starts, so a key missing stops that competitor and not the night's suppliers
function scraperAccess(code: CompetitorCode): ScraperAccess {
  const baseUrl = process.env.SCRAPER_API_URL;
  const { serviceSource } = competitorEnv(code);
  if (!baseUrl) throw new ConfigError("SCRAPER_API_URL is not set (see .env.example)");
  if (!serviceSource || !SOURCE_NAME.test(serviceSource)) {
    throw new ConfigError(`${envPrefix(code)}_SOURCE is not set to a source name of the collection service (see .env.example)`);
  }
  return { baseUrl, apiKey: required("SCRAPER_API_KEY"), serviceSource };
}

export interface PricesAccess {
  baseUrl: string;
  apiKey: string;
  // The source of each competitor the env names, by our code
  sources: Partial<Record<CompetitorCode, string>>;
  // The variables that name no source the service could have, for the log: only that competitor goes without
  broken: string[];
}

// What the app asks the service's prices on request with (src/server.ts)
export function pricesAccess(env: NodeJS.ProcessEnv = process.env): PricesAccess {
  if (!env.SCRAPER_API_URL) throw new ConfigError("SCRAPER_API_URL is not set (see .env.example)");
  if (!env.SCRAPER_API_KEY) throw new ConfigError("SCRAPER_API_KEY is not set (see .env.example)");
  const named = COMPETITOR_CODES.flatMap((code) => {
    const { serviceSource } = competitorEnv(code, env);
    return serviceSource === undefined ? [] : [{ code, serviceSource }];
  });
  const isSound = ({ serviceSource }: { serviceSource: string }): boolean => SOURCE_NAME.test(serviceSource);
  return {
    baseUrl: env.SCRAPER_API_URL, apiKey: env.SCRAPER_API_KEY,
    sources: Object.fromEntries(named.filter(isSound).map(({ code, serviceSource }) => [code, serviceSource])),
    broken: named.filter((each) => !isSound(each)).map(({ code }) => `${envPrefix(code)}_SOURCE`),
  };
}

async function fetchCatalog(code: CompetitorCode, context: FetchContext): Promise<CatalogSnapshot> {
  const { baseUrl, apiKey, serviceSource } = scraperAccess(code);
  const client = new ScraperClient(baseUrl, apiKey, context.secrets, context.signal);
  const source = (await client.sources()).find((each) => each.name === serviceSource);
  if (!source) throw new ScraperError(`${code}: the collection service has no source ${envPrefix(code)}_SOURCE names for this key`);
  context.log(`${code}: ${sourceLine(source)}`);
  const items = await client.allItems(serviceSource, context.log);
  // The import prints the snapshot's warnings and keeps them with the run
  return feedSnapshot(normalizeItems(items, COMPETITORS[code]), sourceWarnings(source, new Date()));
}

export function competitorAdapter(code: CompetitorCode): SupplierAdapter {
  return {
    source: { code, name: competitorEnv(code).name, kind: "competitor" },
    fetchCatalog: (context) => fetchCatalog(code, context),
    // The service's state of every source of this key: whether it is enabled and how its last run ended
    probe: async (context) => {
      const { baseUrl, apiKey } = scraperAccess(code);
      const client = new ScraperClient(baseUrl, apiKey, context.secrets, context.signal);
      for (const source of await client.sources()) context.log(sourceLine(source));
    },
  };
}

// The value of COMPETITOR_<X>_NIGHTLY_EMBED that lets a run of the embeddings without --only take the competitor
const NIGHTLY_EMBED_ON = "on";

// The competitors of the database a run of the embeddings without --only (the nightly one) takes: each whose
// COMPETITOR_<X>_NIGHTLY_EMBED is on, so the paid vectors of a competitor just imported wait for the owner's first run
// with --only (decision 2026-12-01). A line on each left out; --only takes a competitor whatever the variable says.
export function nightlyEmbedCompetitors(codes: CompetitorCode[], log: (line: string) => void,
  env: NodeJS.ProcessEnv = process.env): CompetitorCode[] {
  return codes.filter((code) => {
    const variable = `${envPrefix(code)}_NIGHTLY_EMBED`;
    const isOn = env[variable]?.trim().toLowerCase() === NIGHTLY_EMBED_ON;
    if (!isOn) log(`${code}: ${variable} is not ${NIGHTLY_EMBED_ON}, no vectors without --only ${code}`);
    return isOn;
  });
}

// The competitors of a run without --only: each one due at this hour (src/worker.ts) whose source the env names, once a
// day while the service's address is set (a read of a feed is about 30 requests, the service collects weekly), with a
// line on the rest; an hour with none due says nothing
export function nightlyCompetitors(log: (line: string) => void, isDue: (code: CompetitorCode) => boolean):
  SupplierAdapter[] {
  const due = COMPETITOR_CODES.filter(isDue);
  if (!due.length) return [];
  if (!process.env.SCRAPER_API_URL) {
    log("competitors: SCRAPER_API_URL is not set, none read");
    return [];
  }
  const codes = due.filter((code) => {
    const isNamed = competitorEnv(code).serviceSource !== undefined;
    if (!isNamed) log(`${code}: ${envPrefix(code)}_SOURCE is not set, not read`);
    return isNamed;
  });
  log(`competitors: ${codes.join(", ") || "none"}`);
  return codes.map(competitorAdapter);
}
