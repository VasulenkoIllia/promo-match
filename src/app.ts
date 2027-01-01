import { STATUS_CODES } from "node:http";
import { relative, sep } from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { UsersService } from "./auth/admin.js";
import { registerAdminRoutes, registerLinkRoutes } from "./auth/admin-routes.js";
import {
  type AuthOptions, refuseCrossSite, registerSessionRoutes, registerSignInRoute, requireAdmin, requireUser,
} from "./auth/routes.js";
import { registerCatalogRoutes } from "./catalog/routes.js";
import { registerClientRoutes } from "./clients/routes.js";
import type { ClientsService } from "./clients/store.js";
import type { OnlineDiscountService } from "./competitors/online-discount.js";
import { registerAdminOnlineDiscountRoutes, registerOnlineDiscountRoutes } from "./competitors/online-discount-routes.js";
import { registerAdminCompetitorSettingsRoutes, registerCompetitorSettingsRoutes } from "./competitors/settings-routes.js";
import type { CompetitorSettingsService } from "./competitors/settings-service.js";
import type { PriceOrdersService } from "./competitors/price-orders.js";
import { registerPriceRoutes } from "./competitors/price-routes.js";
import { registerConfirmationRoutes } from "./confirmations/routes.js";
import type { ConfirmationsService } from "./confirmations/store.js";
import type { CostLedger } from "./costs/ledger.js";
import { registerCostRoutes } from "./costs/routes.js";
import type { CostsService } from "./costs/store.js";
import type { CatalogService } from "./catalog/store.js";
import { registerDeliveryNoteRoutes } from "./delivery-notes/routes.js";
import type { DeliveryNotesService } from "./delivery-notes/store.js";
import type { DocumentSettingsService } from "./documents/settings.js";
import { registerDocumentSettingsRoutes } from "./documents/settings-routes.js";
import { registerGradeRoutes } from "./grades/routes.js";
import type { GradesService } from "./grades/store.js";
import { registerInvoiceRoutes } from "./invoices/routes.js";
import type { InvoicesService } from "./invoices/store.js";
import { registerOfferRoutes } from "./offers/routes.js";
import type { OffersService } from "./offers/store.js";
import { registerOwnProductRoutes } from "./own-products/routes.js";
import type { SupplierPhotos } from "./photos/proxy.js";
import type { PriceCollectionsService } from "./price-comparisons/collection.js";
import { registerPriceCollectionRoutes, registerPriceComparisonRoutes } from "./price-comparisons/routes.js";
import type { PriceComparisonsService } from "./price-comparisons/store.js";
import { ARCHIVE_PHOTO_PATH, IMAGE_SERVER_PHOTO_PATH, registerPhotoRoutes, registerStoredPhotoRoute } from "./photos/routes.js";
import type { OwnProductsService } from "./own-products/store.js";
import { registerOrderRoutes } from "./orders/routes.js";
import type { OrdersService } from "./orders/store.js";
import { registerProfileRoutes } from "./profile/routes.js";
import type { ProfileService } from "./profile/store.js";
import { registerReminderRoutes } from "./reminders/routes.js";
import type { RemindersService } from "./reminders/store.js";
import type { SearchJournal } from "./search/journal.js";
import { registerSearchRoutes } from "./search/routes.js";
import type { SearchService } from "./search/search.js";
import { registerAdminSettingsRoutes, registerSettingsRoutes } from "./search/settings-routes.js";
import type { SearchSettingsService } from "./search/settings-store.js";
import type { SuppliersService } from "./suppliers/overview.js";
import { registerSupplierRoutes } from "./suppliers/overview-routes.js";
import type { SupplierSettingsService } from "./suppliers/settings.js";
import { registerAdminSupplierRoutes } from "./suppliers/settings-routes.js";

export interface AppOptions {
  logLevel?: string;
  // Folder with the built screen (dist/web-erp, docs/decisions.md, stage 6), served on /; unset in development, where
  // its Vite serves it
  webRoot?: string;
  // Readiness: resolves when the database answers, otherwise /ready returns 503
  checkDatabase?: () => Promise<unknown>;
  // Signing in. Unset, the app has no API at all: search and ownProducts are served behind it, never without it
  auth?: AuthOptions;
  // The admin's users API (/api/admin) and the pages of its one-time links (/api/auth/invite, /api/auth/reset); unset,
  // or without auth, the app has none
  users?: UsersService;
  // The search API (/api/search); unset, the app has none
  search?: SearchService;
  // A user's searches per minute; unset, the search's own default
  searchRatePerMinute?: number;
  // The journal of searches (src/search/journal.ts); unset, the searches are kept nowhere
  searchJournal?: SearchJournal;
  // The ledger of paid AI calls the searches write to (src/costs/ledger.ts); unset, they write nothing
  costLedger?: CostLedger;
  // The admin's «Витрати» page (/api/admin/ai-costs, src/costs/routes.ts); unset, the app has none
  costs?: CostsService;
  // The search settings (/api/search/settings, the admin's /api/admin/search-settings); unset, the app has neither and a
  // search runs with the code's defaults
  searchSettings?: SearchSettingsService;
  // The own products API (/api/own-products); unset, the app has none
  ownProducts?: OwnProductsService;
  // The price comparisons (/api/price-comparisons), for every signed-in role; unset, the app has none
  priceComparisons?: PriceComparisonsService;
  // The collections of a comparison's prices (/api/price-comparisons/:comparisonId/collection); unset, the app has none
  priceCollections?: PriceCollectionsService;
  // The grades of found models (/api/search/grades); unset, the app has none
  grades?: GradesService;
  // The «Постачальники» screen's overview and cards (/api/suppliers), for every signed-in role; unset, the app has none
  suppliers?: SuppliersService;
  // Saving a supplier's settings (/api/admin/suppliers/:code/settings); unset, the app has none
  supplierSettings?: SupplierSettingsService;
  // The suppliers' catalogue (/api/catalog), for every signed-in role; unset, the app has none
  catalog?: CatalogService;
  // A competitor's prices collected on request (/api/catalog/models/:modelId/prices); unset, the app has none
  competitorPrices?: PriceOrdersService;
  // The competitors' discount on an order placed online (/api/competitors/online-discounts, the admin's
  // /api/admin/competitors/:code/online-discount); unset, the app has neither
  onlineDiscounts?: OnlineDiscountService;
  // How each competitor is read (/api/competitors/settings, the admin's /api/admin/competitors/:code/settings); unset,
  // the app has neither
  competitorSettings?: CompetitorSettingsService;
  // The clients the orders are for (/api/clients), for every signed-in role; unset, the app has none
  clients?: ClientsService;
  // The orders of the clients (/api/orders), for every signed-in role; unset, the app has none
  orders?: OrdersService;
  // The offers of an order (/api/orders/:orderId/offer, /api/offers), for every signed-in role; unset, the app has none
  offers?: OffersService;
  // The offer approved and the confirmations of an order (/api/orders/:orderId/approval, /api/confirmations), for every
  // signed-in role; unset, the app has none
  confirmations?: ConfirmationsService;
  // The delivery notes of an order (/api/orders/:orderId/delivery-note, /api/delivery-notes), for every signed-in role;
  // unset, the app has none
  deliveryNotes?: DeliveryNotesService;
  // The invoice of an order and its payments (/api/orders/:orderId/invoice, /api/invoices), for every signed-in role;
  // unset, the app has none
  invoices?: InvoicesService;
  // The reminders of an invoice not paid in time (/api/invoices/:invoiceId/reminders, /api/reminders), for every signed-in
  // role; unset, the app has none
  reminders?: RemindersService;
  // The user's own name and photo for the documents (/api/profile); unset, the app has none
  profile?: ProfileService;
  // Our details, the defaults and the numbers of the documents (/api/admin/document-settings); unset, the app has none
  documentSettings?: DocumentSettingsService;
  // Makito photos through the server (/api/photos/makito), which adds the token; unset, the app has none
  supplierPhotos?: SupplierPhotos;
  // Macma and Easy Gifts photos out of their ZIP archives (/api/photos/promotray); unset, the app has none
  archivePhotos?: SupplierPhotos;
  // Easy Gifts photos its archive lacks, from its image server (/api/photos/easygifts); unset, the app has none
  imageServerPhotos?: SupplierPhotos;
  // The folder of the reduced photo copies (/api/photos/stored, src/photos/thumbs.ts); unset, the app has none
  photoStoreDir?: string;
}

const CLIENT_ERROR = 400;
const SERVER_ERROR = 500;
// The last status Fastify can send
const LAST_STATUS = 599;
const API_PATH = /^\/api(?:\/|$)/;
// A missing file (/assets/app.js) gets a 404, never the HTML page; so does a client route whose last part has a dot
const FILE_PATH = /\/[^/]+\.[a-z0-9]+$/i;
const IMMUTABLE = "public, max-age=31536000, immutable";
// The assets folder holds files only, and a hidden file is a file too: both get the 404, never the page
const ASSETS_PATH = /^\/assets(?:\/|$)/;
const HIDDEN_PATH = /\/\./;

// Fastify sets statusCode on the errors it raises (bad JSON, failed schema check); anything else thrown, or a
// status above 599, is a 500
function statusOf(error: unknown): number {
  if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
    && error.statusCode >= CLIENT_ERROR && error.statusCode <= LAST_STATUS) {
    return error.statusCode;
  }
  return SERVER_ERROR;
}

// Only Fastify's own errors (code FST_*) explain themselves to the client:
// an error from a library may carry a URL or part of a key in its message
function clientMessage(error: unknown, statusCode: number): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string" && error.code.startsWith("FST_")) {
    return error.message;
  }
  return STATUS_CODES[statusCode] ?? "Error";
}

// Fastify's request line with the url cut before its query: a token or an email in ?key=value stays out of it.
// Fastify's own line also logs the accept-version header, which no route here reads.
export function requestLine(request: FastifyRequest): Record<string, unknown> {
  return {
    method: request.method,
    url: request.url.split("?", 1)[0] ?? request.url,
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

// A logged error without its meta and with its cause's message alone: a database error quotes the whole row that failed
// there, a client's address or our IBAN among it
export function errorLine(error: unknown): { type: string; message: string; stack: string; [key: string]: unknown } {
  if (!(error instanceof Error)) return { type: typeof error, message: String(error), stack: "" };
  const { cause } = error;
  return {
    ...Object.fromEntries(Object.entries(error).filter(([key]) => key !== "meta" && key !== "cause")),
    type: error.name,
    message: error.message,
    stack: error.stack ?? "",
    ...(cause instanceof Error ? { causeMessage: cause.message } : {}),
  };
}

// A route of the screen's router: GET or HEAD outside /api and the assets folder, without a file extension or a hidden
// part (the query is left out)
function isPage(method: string, url: string): boolean {
  const path = url.split("?", 1)[0] ?? url;
  return (method === "GET" || method === "HEAD") && !API_PATH.test(path) && !FILE_PATH.test(path)
    && !ASSETS_PATH.test(path) && !HIDDEN_PATH.test(path);
}

// Vite names files in assets/ by content hash, so they never change under the same name
function cacheAssets(root: string) {
  return (reply: FastifyReply, filePath: string) => {
    if (relative(root, filePath).startsWith(`assets${sep}`)) reply.header("cache-control", IMMUTABLE);
  };
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  // Traefik reaches the app over the Docker network, so private addresses count as proxies and request.ip is the
  // last address before them. Another container on the shared proxy network could still set X-Forwarded-For:
  // never grant access by request.ip alone.
  const app = Fastify({
    logger: options.logLevel ? { level: options.logLevel, serializers: { req: requestLine, err: errorLine } } : false,
    trustProxy: ["loopback", "linklocal", "uniquelocal"],
    // A field the schema does not know is refused, not dropped: a typo in a filter would search without it
    ajv: { customOptions: { removeAdditional: false } },
  });

  // 5xx: logged with its stack (errorLine), answered without details (no stack or database message to the client)
  app.setErrorHandler((error, request, reply) => {
    const statusCode = statusOf(error);
    if (statusCode >= SERVER_ERROR) {
      request.log.error({ err: error }, "request failed");
      return reply.code(statusCode).send({ error: STATUS_CODES[statusCode] ?? "Internal Server Error" });
    }
    return reply.code(statusCode).send({ error: clientMessage(error, statusCode) });
  });

  app.get("/health", (_request, reply) => reply.send({ status: "ok" }));

  const { checkDatabase } = options;
  if (checkDatabase) {
    app.get("/ready", async (request, reply) => {
      try {
        await checkDatabase();
        return { status: "ok" };
      } catch (error) {
        request.log.error({ err: error }, "readiness check failed");
        return reply.code(503).send({ status: "unavailable" });
      }
    });
  }

  const {
    auth, users, search, searchSettings, ownProducts, priceComparisons, priceCollections, grades, suppliers, supplierSettings, catalog, supplierPhotos,
    archivePhotos, imageServerPhotos, photoStoreDir, costs, competitorPrices, onlineDiscounts, competitorSettings,
    clients, orders, offers, confirmations, deliveryNotes, invoices, reminders, profile, documentSettings,
  } = options;
  if (auth) {
    app.decorateRequest("user", null);
    registerSignInRoute(app, auth);
    if (users) registerLinkRoutes(app, users);
    // A scope of its own: every route registered in it passes these hooks, whatever its URL looks like
    void app.register((signedIn, _options, done) => {
      signedIn.addHook("onRequest", refuseCrossSite);
      signedIn.addHook("onRequest", requireUser(auth.service));
      // Answers hold purchase prices: not for a browser's or a proxy's cache
      signedIn.addHook("onSend", (_request, reply, _payload, next) => {
        void reply.header("cache-control", "no-store");
        next();
      });
      registerSessionRoutes(signedIn, auth);
      if (search) {
        registerSearchRoutes(signedIn, search, options.searchRatePerMinute, options.searchJournal, searchSettings, options.costLedger);
      }
      if (searchSettings) registerSettingsRoutes(signedIn, searchSettings);
      if (ownProducts) registerOwnProductRoutes(signedIn, ownProducts);
      if (priceComparisons) registerPriceComparisonRoutes(signedIn, priceComparisons);
      if (priceCollections) registerPriceCollectionRoutes(signedIn, priceCollections);
      if (grades) registerGradeRoutes(signedIn, grades);
      if (suppliers) registerSupplierRoutes(signedIn, suppliers);
      if (catalog) registerCatalogRoutes(signedIn, catalog);
      if (competitorPrices) registerPriceRoutes(signedIn, competitorPrices);
      if (onlineDiscounts) registerOnlineDiscountRoutes(signedIn, onlineDiscounts);
      if (competitorSettings) registerCompetitorSettingsRoutes(signedIn, competitorSettings);
      if (clients) registerClientRoutes(signedIn, clients);
      if (orders) registerOrderRoutes(signedIn, orders);
      if (offers) registerOfferRoutes(signedIn, offers);
      if (confirmations) registerConfirmationRoutes(signedIn, confirmations);
      if (deliveryNotes) registerDeliveryNoteRoutes(signedIn, deliveryNotes);
      if (invoices) registerInvoiceRoutes(signedIn, invoices);
      if (reminders) registerReminderRoutes(signedIn, reminders);
      if (profile) registerProfileRoutes(signedIn, profile);
      if (supplierPhotos) registerPhotoRoutes(signedIn, supplierPhotos);
      if (archivePhotos) registerPhotoRoutes(signedIn, archivePhotos, ARCHIVE_PHOTO_PATH, "macma");
      if (imageServerPhotos) registerPhotoRoutes(signedIn, imageServerPhotos, IMAGE_SERVER_PHOTO_PATH, "easygifts");
      if (photoStoreDir) registerStoredPhotoRoute(signedIn, photoStoreDir);
      // A scope inside it: its hook runs after the session's, and every route there is the admin's alone
      if (users || searchSettings || supplierSettings || costs || onlineDiscounts || competitorSettings || documentSettings) {
        void signedIn.register((admin, _adminOptions, adminDone) => {
          admin.addHook("onRequest", requireAdmin);
          if (users) registerAdminRoutes(admin, users);
          if (searchSettings) registerAdminSettingsRoutes(admin, searchSettings);
          if (supplierSettings) registerAdminSupplierRoutes(admin, supplierSettings);
          if (costs) registerCostRoutes(admin, costs);
          if (onlineDiscounts) registerAdminOnlineDiscountRoutes(admin, onlineDiscounts);
          if (competitorSettings) registerAdminCompetitorSettingsRoutes(admin, competitorSettings);
          if (documentSettings) registerDocumentSettingsRoutes(admin, documentSettings);
          adminDone();
        });
      }
      done();
    });
  }

  const { webRoot } = options;
  if (webRoot) {
    void app.register(fastifyStatic, {
      root: webRoot,
      // Hidden files (a .DS_Store copied from web-erp/public, editor files) are never served
      dotfiles: "ignore",
      setHeaders: cacheAssets(webRoot),
    });
  }

  // A page of the screen's own router gets its index.html
  app.setNotFoundHandler((request, reply) => {
    if (webRoot && isPage(request.method, request.url)) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "Not Found" });
  });

  return app;
}
