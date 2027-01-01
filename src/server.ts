import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { createUsersService } from "./auth/admin.js";
import { isLoopbackHostname } from "./auth/session.js";
import { createAuthService } from "./auth/store.js";
import { config, ConfigError } from "./config.js";
import { createPrisma } from "./db.js";
import { createCatalogService } from "./catalog/store.js";
import { createClientsService } from "./clients/store.js";
import { pricesAccess } from "./competitors/adapter.js";
import { CollectionsClient } from "./competitors/collections-api.js";
import { createOnlineDiscountService } from "./competitors/online-discount.js";
import { type CollectedSources, type PriceCollector, type PriceLog, PriceOrders } from "./competitors/price-orders.js";
import { startPriceTimer } from "./competitors/price-timer.js";
import { ScraperError } from "./competitors/scraper-api.js";
import { namedSources, readCompetitorSettings } from "./competitors/settings.js";
import { createCompetitorSettingsService, runLimitsFromEnv } from "./competitors/settings-service.js";
import { createConfirmationsService } from "./confirmations/store.js";
import { createCostLedger } from "./costs/ledger.js";
import { aiCostMarkup } from "./costs/markup.js";
import { createCostsService } from "./costs/store.js";
import { createDeliveryNotesService } from "./delivery-notes/store.js";
import { createDocumentSettingsService } from "./documents/settings.js";
import { createGradesService } from "./grades/store.js";
import { createInvoicesService } from "./invoices/store.js";
import { createPictureReader } from "./offers/pictures.js";
import { createOffersService } from "./offers/store.js";
import { createOwnProductsService } from "./own-products/store.js";
import { createArchivePhotos } from "./photos/archive.js";
import { createImageServerPhotos } from "./photos/image-server.js";
import { createMakitoPhotos, type SupplierPhotos } from "./photos/proxy.js";
import { PriceCollections } from "./price-comparisons/collection.js";
import { createPriceComparisonsService } from "./price-comparisons/store.js";
import { createOrdersService } from "./orders/store.js";
import { createProfileService } from "./profile/store.js";
import { createRemindersService } from "./reminders/store.js";
import { createSearchJournal } from "./search/journal.js";
import { journalWriter, pruneSearchJournal, scheduleJournalPrune } from "./search/journal-store.js";
import { FeatureChecker } from "./search/feature-check.js";
import { createMessageFromEnv, type QueryParser, queryParserFromEnv, queryParseModelFromEnv } from "./search/query-parse.js";
import { postgresReadings } from "./search/query-readings.js";
import { createSearchService, dailyBudgetFromEnv, QueryEmbedder, type SearchService } from "./search/search.js";
import { createSearchSettingsService } from "./search/settings-store.js";
import { ARCHIVE_ORIGIN, ArchiveReader } from "./suppliers/macma/archive.js";
import { imageServerLoginFromEnv, imageServerPhotoUrl } from "./suppliers/macma/images.js";
import { createSuppliersService } from "./suppliers/overview.js";
import { SCHEDULE_TIME_ZONE } from "./suppliers/settings.js";
import { createSupplierSettingsService } from "./suppliers/settings.js";
import { MakitoSession } from "./suppliers/makito/api.js";

// Below stop_grace_period in docker-compose.yml, so the app exits on its own before Docker kills it
const SHUTDOWN_TIMEOUT_MS = 10_000;
const IDLE_SWEEP_MS = 500;

function searchService(prisma: ReturnType<typeof createPrisma>, parser: QueryParser, checker: FeatureChecker): SearchService {
  return createSearchService(prisma, new QueryEmbedder(dailyBudgetFromEnv("SEARCH_BUDGET_USD")), parser, {}, checker);
}

// Makito gives its photos only with its token; without its keys the screen shows them as broken pictures
function makitoPhotos(): SupplierPhotos | undefined {
  const clientId = process.env.MAKITO_CLIENT_ID;
  const clientSecret = process.env.MAKITO_CLIENT_SECRET;
  return clientId && clientSecret ? createMakitoPhotos(new MakitoSession({ clientId, clientSecret }, [])) : undefined;
}

// Easy Gifts' photos its archive lacks; a broken EASYGIFTS_IMAGES_URL turns them off with an error in the log, while the
// app starts: they are not worth an outage (the worker stops on it, so the import never drops them for it)
function imageServerPhotos(): { photos: SupplierPhotos } | { offReason: string; isBroken: boolean } {
  try {
    const login = imageServerLoginFromEnv();
    return login ? { photos: createImageServerPhotos(login) } : { offReason: "EASYGIFTS_IMAGES_URL is not set", isBroken: false };
  } catch (error) {
    if (error instanceof ConfigError) return { offReason: error.message, isBroken: true };
    throw error;
  }
}

// The competitors' prices on request; without the collection service's address or key, or with a broken address, the cards
// show the prices collected before and offer no new collection, and so does a competitor without its source
function priceCollector(signal: AbortSignal, sources: () => Promise<CollectedSources>): { collector: PriceCollector } | { offReason: string } {
  try {
    const access = pricesAccess();
    return { collector: { client: new CollectionsClient(access.baseUrl, access.apiKey, signal), sources } };
  } catch (error) {
    if (error instanceof ConfigError || error instanceof ScraperError) return { offReason: error.message };
    throw error;
  }
}

// Which competitors' prices can be asked for, once at the start; their settings may change while the app runs
async function logCollectedSources(prisma: ReturnType<typeof createPrisma>, log: PriceLog): Promise<void> {
  try {
    const { sources, broken } = namedSources(await readCompetitorSettings(prisma));
    const codes = Object.keys(sources).join(", ");
    if (codes) log.info({}, `competitor prices on request: ${codes}`);
    else log.warn({}, "competitor prices on request off: no competitor has a source of the collection service");
    if (broken.length) log.error({}, `competitor prices on request off for ${broken.join(", ")}: not a source name of the collection service`);
  } catch (error) {
    log.error({ err: error }, "competitor prices on request: the competitors' settings were not read");
  }
}

// Production serves the built screen (dist/web-erp); in development its Vite serves it and proxies the API here
function builtScreen(): string | undefined {
  const root = join(import.meta.dirname, "web-erp");
  if (existsSync(root)) return root;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${root} is missing: the image was built without the web app (pnpm run build)`);
  }
  return undefined;
}

export async function startServer(): Promise<void> {
  const webRoot = builtScreen();

  const prisma = createPrisma(config.databaseUrl, (error) => app.log.error({ err: error }, "database pool error"));
  // The reading and the feature check share Claude's key, each with a day's limit of its own: any user may turn the
  // check on for a search, and a spent check must not leave everyone's text unread
  const createMessage = createMessageFromEnv();
  const parser = queryParserFromEnv(dailyBudgetFromEnv("QUERY_PARSE_BUDGET_USD"), postgresReadings(prisma),
    queryParseModelFromEnv(), createMessage);
  const checker = new FeatureChecker(parser.model, dailyBudgetFromEnv("FEATURE_CHECK_BUDGET_USD"), createMessage);
  const supplierPhotos = makitoPhotos();
  const imageServer = imageServerPhotos();
  const archivePhotos = createArchivePhotos(new ArchiveReader());
  // By the start of the photo's link, as web-erp/src/core/format.ts has them for the screen
  const readOfferPicture = createPictureReader(config.photoStoreDir, [
    { origin: "https://apis.makito.es/catalog/assets/", photos: supplierPhotos },
    { origin: `${ARCHIVE_ORIGIN}/`, photos: archivePhotos },
    { origin: imageServerPhotoUrl(""), photos: "photos" in imageServer ? imageServer.photos : undefined },
  ]);
  const searchJournal = createSearchJournal(journalWriter(prisma));
  const supplierSettings = createSupplierSettingsService(prisma);
  const closing = new AbortController();
  const collections = priceCollector(closing.signal, async () => namedSources(await readCompetitorSettings(prisma)).sources);
  const priceLog: PriceLog = {
    info: (fields, message) => app.log.info(fields, message),
    warn: (fields, message) => app.log.warn(fields, message),
    error: (fields, message) => app.log.error(fields, message),
  };
  const competitorPrices = new PriceOrders(prisma, "collector" in collections ? collections.collector : undefined, priceLog);
  const priceCollections = new PriceCollections(prisma, competitorPrices, priceLog, () => priceTimer.runNow());
  // Read once: a broken AI_COST_MARKUP stops the start, before any search is paid for
  const markup = aiCostMarkup();
  const app = buildApp({
    logLevel: config.logLevel,
    webRoot,
    checkDatabase: () => prisma.$queryRaw`SELECT 1`,
    auth: { service: createAuthService(prisma), isCookieSecure: !isLoopbackHostname(config.host) },
    users: createUsersService(prisma),
    search: searchService(prisma, parser, checker),
    searchRatePerMinute: config.searchRatePerMinute,
    searchJournal,
    costLedger: createCostLedger(prisma, markup),
    costs: createCostsService(prisma, SCHEDULE_TIME_ZONE),
    searchSettings: createSearchSettingsService(prisma),
    ownProducts: createOwnProductsService(prisma),
    priceComparisons: createPriceComparisonsService(prisma, priceLog, competitorPrices),
    priceCollections,
    grades: createGradesService(prisma),
    suppliers: createSuppliersService(prisma, supplierSettings),
    supplierSettings,
    catalog: createCatalogService(prisma),
    competitorPrices,
    onlineDiscounts: createOnlineDiscountService(prisma),
    competitorSettings: createCompetitorSettingsService(prisma, runLimitsFromEnv(markup)),
    clients: createClientsService(prisma),
    orders: createOrdersService(prisma),
    offers: createOffersService(prisma, readOfferPicture, { warn: (fields, message) => app.log.warn(fields, message) }),
    confirmations: createConfirmationsService(prisma),
    deliveryNotes: createDeliveryNotesService(prisma),
    invoices: createInvoicesService(prisma),
    reminders: createRemindersService(prisma),
    profile: createProfileService(prisma),
    documentSettings: createDocumentSettingsService(prisma),
    supplierPhotos,
    archivePhotos,
    ...("photos" in imageServer ? { imageServerPhotos: imageServer.photos } : {}),
    photoStoreDir: config.photoStoreDir,
  });
  if (!supplierPhotos) app.log.warn("Makito photos off: MAKITO_CLIENT_ID or MAKITO_CLIENT_SECRET is not set");
  if ("offReason" in imageServer) {
    const line = `Easy Gifts image server off: ${imageServer.offReason}`;
    if (imageServer.isBroken) app.log.error(line);
    else app.log.warn(line);
  }
  if (!parser.isConfigured) {
    app.log.warn("query parse off: ANTHROPIC_API_KEY is not set, the search embeds a text not read before as it is");
  }
  if ("offReason" in collections) app.log.warn(`competitor prices on request off: ${collections.offReason}`);
  else void logCollectedSources(prisma, priceLog);
  // The open orders first: those that end make room for the comparisons' next pages
  const priceTimer = startPriceTimer(async (signal) => {
    const isOrderOpen = await competitorPrices.advanceAll(signal);
    try {
      const isRunOpen = await priceCollections.step(signal);
      return isOrderOpen || isRunOpen;
    } catch (error) {
      if (!signal.aborted) priceLog.error({ err: error }, "price comparisons: the queue was not taken further");
      return false;
    }
  }, priceLog);
  // Before the requests under way are waited for: a call to a collection service that hangs would outlast the shutdown.
  // The order goes on there, and the next start reads it
  app.addHook("preClose", () => {
    closing.abort();
    return Promise.resolve();
  });
  const journalPrune = scheduleJournalPrune((signal) => pruneSearchJournal(prisma, new Date(), signal), app.log);
  // The journal's writes started by the last answers, a pruning and a step of the price orders under way finish before
  // the database closes
  app.addHook("onClose", async () => {
    await Promise.all([journalPrune.stop(), priceTimer.stop(), searchJournal.settle()]);
    await prisma.$disconnect();
  });

  async function shutdown(signal: string): Promise<void> {
    app.log.info({ signal }, "shutting down");
    setTimeout(() => {
      app.log.error("shutdown timed out, forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // A keep-alive connection that goes idle during close would hold it open until its timeout
    const sweep = setInterval(() => app.server.closeIdleConnections(), IDLE_SWEEP_MS);
    await app.close();
    clearInterval(sweep);
    process.exit(0);
  }

  // process.on with a flag, not once: Ctrl+C in pnpm run dev also brings the signal that pnpm and Node's watch mode
  // pass on, which would kill the app halfway through closing
  let isShuttingDown = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      shutdown(signal).catch((error: unknown) => {
        app.log.error({ err: error }, "shutdown failed");
        process.exit(1);
      });
    });
  }

  await app.listen({ host: config.host, port: config.port });
}
