// The embeddings run of each source in turn (docs/integrations.md, «Ембедінги каталогу»): texts, then photos with their
// reduced copies, under a lease and a spending limit, logged in sync_run (kind embed). A dry run reads the database and
// a few photos for their size, prints what a run would send and what it would cost at list prices, and writes nothing.
import { COMPETITOR_PHOTO_CONCURRENCY, vectorPhotoLimit } from "../competitors/photos.js";
import { type CompetitorSettingsMap, settingsOf } from "../competitors/settings.js";
import { isCompetitorCode } from "../competitors/supplier-codes.js";
import type { RunCosts } from "../costs/ledger.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ImportStopped } from "../import/errors.js";
import { findSource, finishRun, startRun } from "../import/lock.js";
import { checkDatabase, describeError } from "../import/run.js";
import { checkStore, missingThumbs, PhotoStoreError } from "../photos/thumbs.js";
import type { UrlFetch } from "../suppliers/http.js";
import { photoFetchFor } from "../suppliers/registry.js";
import { scrub } from "../suppliers/secrets.js";
import type { FetchContext } from "../suppliers/types.js";
import { ProviderError } from "./api.js";
import { type Budget, BudgetReached } from "./batch.js";
import { downloadImage, RefusedLink } from "./image.js";
import { leaseName, releaseWorkerLease, renewWorkerLease, takeWorkerLease } from "./lease.js";
import { embedPhotos, type EmbedJob, emptyPhotoCounts, type PhotoCounts } from "./photos.js";
import type { EmbeddingProvider } from "./provider.js";
import { nextPhotos, photoTotals, type PhotoTotals, readMarkedThumbs, refreshSearchRanks } from "./store.js";
import { textChars } from "./text.js";
import { embedTexts, emptyTextCounts, readTextPlan, type TextCounts, type TextPlan } from "./texts.js";

export interface EmbedOptions {
  codes: string[];
  // Each competitor's photo hosts and its source in the collection service, which its photos come through
  competitors: CompetitorSettingsMap;
  isDryRun: boolean;
  limit: number | undefined;
  isRetryFailed: boolean;
  // The provider of a run; a dry run prices with each of these
  providers: EmbeddingProvider[];
  // Required for a run, unused by a dry run
  budget: Budget | undefined;
  context: FetchContext;
  // PHOTO_STORE_DIR (src/photos/thumbs.ts); undefined: vectors only, no reduced copies
  storeDir: string | undefined;
  // The owner's markup the ledger writes a run's cost with (src/costs/markup.ts)
  aiCostMarkup: number;
}

// A source's run as one action of the ledger of AI costs, by what its budget counted; nothing before the budget counted
export function embedRunCosts(code: string, provider: EmbeddingProvider, counts: Record<string, unknown>,
  texts: TextCounts, photos: PhotoCounts, markup: number): RunCosts {
  const { spentUsd } = counts;
  if (typeof spentUsd !== "number") return { spends: [], markup };
  return {
    spends: [{
      action: isCompetitorCode(code) ? "competitor_vectors" : "catalog_vectors", provider: provider.code, model: provider.name,
      photos: photos.sent, textChars: texts.chars, listUsd: spentUsd,
    }],
    markup,
  };
}

// Photos a dry run downloads per source to learn their size (Voyage prices by pixels)
const SIZE_SAMPLE = 8;
// The size priced when no photo of the sample could be read: the most Voyage bills for one image
const UNKNOWN_PIXELS = 2_000_000;
const USD_DIGITS = 2;
const MEGA = 1_000_000;

function usd(value: number): string {
  return `$${value.toFixed(USD_DIGITS)}`;
}

function textLine(code: string, plan: TextPlan, counts?: TextCounts): string {
  const done = counts ? `embedded ${counts.embedded}, refused ${counts.failed}; ` : "";
  return `${code}: texts of ${plan.total} models: ${done}new ${plan.created.length}, changed ${plan.changed.length},`
    + ` unchanged ${plan.unchanged}, without an English name ${plan.withoutText.length}`;
}

function photoLine(code: string, counts: PhotoCounts): string {
  return `${code}: photos: embedded ${counts.embedded}, reused ${counts.reused}, failed ${counts.failed},`
    + ` deferred ${counts.deferred}; reduced copies stored ${counts.stored}, unreadable ${counts.storeFailed},`
    + ` lost and made again ${counts.lost}; calls ${counts.calls}`;
}

const limitLine = (code: string, photosPerModel: number): string =>
  `${code}: vectors of up to ${photosPerModel} photos per product, first of different colours;`
  + " the rest keep their links only, with no picture on the screen";

function totalsLine(totals: PhotoTotals): string {
  return `photos ${totals.inScope}: ready ${totals.ready}, failed ${totals.failed}, pending ${totals.pending};`
    + ` reduced copies ${totals.thumbs}, to make ${totals.thumbsPending}, failed ${totals.thumbsFailed}`;
}

// The mean size of a few photos still to embed (the first ones by id, of any provider); undefined when none was read.
// The sample only learns sizes, so no provider's pixel bound applies to it
async function meanPixels(db: PrismaClient, sourceId: number, model: string, options: EmbedOptions, photosPerModel: number | null,
  fetchPhoto: UrlFetch | undefined): Promise<number | undefined> {
  const photos = await nextPhotos(db, sourceId, model, 0, SIZE_SAMPLE,
    { isRetryFailed: options.isRetryFailed, isThumbs: false, photosPerModel });
  const sizes: number[] = [];
  // Why the first one that did not come did not: a wrong key or source name shows here, before a paid run
  let failure: string | undefined;
  for (const photo of photos) {
    const download = await downloadImage(photo.url, options.context.signal, fetchPhoto, Number.POSITIVE_INFINITY);
    if (download.kind === "ok") sizes.push(download.info.width * download.info.height);
    else failure ??= `; photo ${photo.id} ${download.kind}: ${download.error}`;
  }
  options.context.log(`size sample: ${sizes.length} of ${photos.length} photos read${failure ?? ""}`);
  return sizes.length ? sizes.reduce((sum, size) => sum + size, 0) / sizes.length : undefined;
}

// Copies the database marks while their files are gone: a run makes them again. On the server this says whether the
// worker sees the volume the copies were made in.
async function logLostThumbs(db: PrismaClient, code: string, sourceId: number, storeDir: string, log: (line: string) => void) {
  const marked = await readMarkedThumbs(db, sourceId);
  const missing = await missingThumbs(storeDir, marked.map((row) => row.sha256));
  const lost = marked.filter((row) => missing.has(row.sha256)).length;
  log(`${code}: reduced copies in ${storeDir}: ${marked.length - lost} of ${marked.length} marked are there, ${lost} lost`);
}

// A competitor whose photo hosts are not set gets its text vectors, its photos wait for them
const isPhotosOff = (code: string, { competitors }: EmbedOptions): boolean =>
  isCompetitorCode(code) && settingsOf(code, competitors).photoHosts === null;
const photosOffLine = (code: string): string => `${code}: photos left for later: its photo hosts are not set`;

// Never called: a run with its photos off reads none
const NO_PHOTO_FETCH: UrlFetch = () => Promise.reject(new RefusedLink("no photo is fetched without its hosts"));

async function planSource(db: PrismaClient, code: string, sourceId: number, options: EmbedOptions): Promise<void> {
  const { log } = options.context;
  if (options.storeDir) await logLostThumbs(db, code, sourceId, options.storeDir, log);
  const photosOff = isPhotosOff(code, options);
  if (photosOff) log(photosOffLine(code));
  const fetchPhoto = photosOff ? NO_PHOTO_FETCH : photoFetchFor(code, options.context.secrets, options.competitors);
  const photosPerModel = vectorPhotoLimit(code);
  if (photosPerModel !== null) log(limitLine(code, photosPerModel));
  let pixels: number | undefined;
  for (const provider of options.providers) {
    const totals = await photoTotals(db, sourceId, provider.name, photosPerModel);
    if (photosPerModel !== null) {
      const { inScope } = await photoTotals(db, sourceId, provider.name, null);
      log(`${code}: ${totals.inScope} of its ${inScope} photos are within the limit`);
    }
    const plan = await readTextPlan({ db, sourceId }, provider.name);
    const texts = [...plan.created, ...plan.changed].slice(0, options.limit);
    const photos = photosOff ? 0 : Math.min(totals.pending + (options.isRetryFailed ? totals.failed : 0), options.limit ?? Infinity);
    if (pixels === undefined && photos) {
      pixels = await meanPixels(db, sourceId, provider.name, options, photosPerModel, fetchPhoto);
      if (pixels === undefined) {
        log(`${code}: WARNING no photo of the size sample could be read; priced at ${UNKNOWN_PIXELS / MEGA} Mpx each`);
        pixels = UNKNOWN_PIXELS;
      }
    }
    const price = provider.priceUsd({
      imagePixels: new Array<number>(photos).fill(pixels ?? 0),
      textChars: texts.reduce((sum, text) => sum + textChars(text.input), 0),
    });
    log(`${code}: ${provider.name}: ${totalsLine(totals)}; to send ${photos}`);
    log(textLine(code, plan));
    log(`${code}: ${provider.name}: estimate ${usd(price)} at list prices for ${photos} photos`
      + ` (about ${((pixels ?? 0) / MEGA).toFixed(2)} Mpx each) and ${texts.length} texts`);
  }
}

async function runSource(db: PrismaClient, code: string, sourceId: number, options: EmbedOptions): Promise<void> {
  const { log, signal, secrets } = options.context;
  const [provider] = options.providers;
  const { budget } = options;
  if (!provider || !budget) throw new ImportStopped("a run needs EMBED_PROVIDER and EMBED_BUDGET_USD");
  // The screen «Постачальники» finds an embeddings run by its provider (src/suppliers/overview.ts), running ones too
  const runId = await startRun(db, sourceId, "embed", { provider: provider.name });
  const name = leaseName(code);
  const photosOff = isPhotosOff(code, options);
  const photosPerModel = vectorPhotoLimit(code);
  if (photosPerModel !== null) log(limitLine(code, photosPerModel));
  const spentBefore = budget.spentUsd;
  const texts = emptyTextCounts();
  const photos = emptyPhotoCounts();
  const counts: Record<string, unknown> = { provider: provider.name, limitUsd: budget.limitUsd, texts, photos };
  try {
    const holder = await takeWorkerLease(db, name, sourceId, runId);
    if (holder) throw new ImportStopped(`${code}: ${holder}`);
    const job: EmbedJob = {
      db, provider, budget, sourceId, limit: options.limit, isRetryFailed: options.isRetryFailed, photosPerModel, signal, secrets,
      fetchPhoto: photosOff ? NO_PHOTO_FETCH : photoFetchFor(code, secrets, options.competitors), storeDir: options.storeDir,
      downloadConcurrency: isCompetitorCode(code) ? COMPETITOR_PHOTO_CONCURRENCY : undefined,
      beforeBatch: async () => {
        signal.throwIfAborted();
        await renewWorkerLease(db, name, runId);
      },
    };
    try {
      log(textLine(code, await embedTexts(job, texts), texts));
      if (photosOff) log(photosOffLine(code));
      else await embedPhotos(job, photos);
      log(`${code}: search ranks changed for ${await refreshSearchRanks(db, sourceId)} photos`);
    } finally {
      counts.spentUsd = budget.spentUsd - spentBefore;
      log(photoLine(code, photos));
      log(`${code}: spent ${usd(budget.spentUsd - spentBefore)} at list prices (run ${usd(budget.spentUsd)}`
        + ` of ${usd(budget.limitUsd)}); provider usage ${JSON.stringify({ texts: texts.usage, photos: photos.usage })}`);
      for (const example of [...texts.examples, ...photos.examples]) log(`${code}:   ${example}`);
    }
    const totals = await photoTotals(db, sourceId, provider.name, photosPerModel);
    const plan = await readTextPlan(job, provider.name);
    counts.totals = { photos: totals, texts: { models: plan.total, ready: plan.unchanged } };
    log(`${code}: in the database (${provider.name}): ${totalsLine(totals)}; texts of ${plan.total} models:`
      + ` ready ${plan.unchanged}`);
    // A full run that leaves photos pending (the CDN deferred them), copies unmade or texts refused is not done: the
    // exit code says so
    const textsLeft = plan.created.length + plan.changed.length;
    const photosLeft = photosOff ? 0 : totals.pending;
    const thumbsLeft = options.storeDir && !photosOff ? totals.thumbsPending : 0;
    if (options.limit === undefined && (photosLeft > 0 || thumbsLeft > 0 || textsLeft > 0)) {
      throw new ImportStopped(`${code}: ${photosLeft} photos still pending, ${thumbsLeft} without a reduced copy`
        + ` and ${textsLeft} texts without a vector; run again (photo.error says why a photo was deferred)`);
    }
    await finishRun(db, runId, counts, undefined, { ...embedRunCosts(code, provider, counts, texts, photos, options.aiCostMarkup), log });
    log(`${code}: done, sync_run ${runId}`);
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error), secrets);
    const costs = { ...embedRunCosts(code, provider, counts, texts, photos, options.aiCostMarkup), log };
    await finishRun(db, runId, counts, message, costs).catch((closeError: unknown) =>
      log(`${code}: sync_run ${runId} not closed: ${scrub(String(closeError), secrets)}`));
    throw error;
  } finally {
    await releaseWorkerLease(db, name, runId).catch((releaseError: unknown) =>
      log(`${code}: lease ${name} not released, it runs out by itself: ${scrub(String(releaseError), secrets)}`));
  }
}

// A failure of the provider, the budget or the photo store would only repeat for the next source
function isRunWide(error: unknown): boolean {
  return error instanceof BudgetReached || error instanceof ProviderError || error instanceof PhotoStoreError;
}

// Every source is tried even when one fails, except after a stop, a reached budget or a provider failure; false when
// any failed
export async function runEmbeddings(db: PrismaClient, options: EmbedOptions): Promise<boolean> {
  const { log, signal, secrets } = options.context;
  await checkDatabase(db, log);
  if (!options.isDryRun && options.storeDir) {
    const leftovers = await checkStore(options.storeDir);
    if (leftovers) log(`photo store: ${leftovers} partial files of a stopped run deleted`);
  }
  let isOk = true;
  let isStopped = false;
  for (const [index, code] of options.codes.entries()) {
    if (signal.aborted || isStopped) {
      log(`not started: ${options.codes.slice(index).join(", ")}`);
      return false;
    }
    try {
      const sourceId = await findSource(db, code);
      if (sourceId === null) throw new ImportStopped(`${code}: no catalogue in the database, run the import first`);
      if (options.isDryRun) {
        await planSource(db, code, sourceId, options);
        log(`${code}: dry run, nothing sent or written`);
      } else {
        await runSource(db, code, sourceId, options);
      }
    } catch (error) {
      isOk = false;
      log(`FAIL ${code}: ${scrub(describeError(error, signal), secrets)}`);
      isStopped = isRunWide(error);
    }
  }
  return isOk && !signal.aborted;
}
