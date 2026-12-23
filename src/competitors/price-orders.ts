// A competitor's prices on request (docs/integrations.md, «Збір цін на запит», owner's decision 2026-12-23): a user asks
// for a product's prices, the collection service collects them for minutes, and the grid is copied into this database.
// The order is kept before the service is asked: a call cut off is made again with the same key, so the site is never
// visited twice for one press. Nobody has to wait on the page: the card's reads and the app's own timer both take an open
// order further, and every step may run twice (two tabs, two copies of the app during a deploy) with one result.
import { randomUUID } from "node:crypto";
import type { CompetitorPriceOrder, PrismaClient } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";
import { jsonParam } from "../import/write.js";
import {
  type Collection, CollectionRefused, type CollectionsClient, CollectionUnavailable, type Snapshot,
} from "./collections-api.js";
import { priceGrid, type PriceGridScope, type PriceTable, priceTable } from "./price-grid.js";
import {
  type PriceForm, priceForm, type PriceRequest, priceRequest, type PriceRequestBody, PriceRequestError,
} from "./price-request.js";
import { ScraperError } from "./scraper-api.js";
import type { CompetitorCode } from "./supplier-codes.js";

// The one competitor whose prices are collected on request, to see how it works (owner's decision 2026-12-23)
export const PRICES_ON_REQUEST: CompetitorCode = "competitor-a";
// Prices collected this recently answer an order of the same or a narrower scope at once (owner's decision 2026-12-23)
const FRESH_SECONDS = 6 * 60 * 60;
const MINUTE_MS = 60_000;
// The service never answered: the user has long gone, and a visit to the site now would surprise
const SEND_LIMIT_MS = 10 * MINUTE_MS;
// The service holds up to 200 products of the project in its queue, some 9 minutes each; past this the order is lost
const ORDER_LIMIT_MS = 48 * 60 * MINUTE_MS;
// The tabs that watch one order share a read of the service, which itself renews the progress every 30 s
const SHARED_READ_MS = 4_000;
const AVAILABILITY_MS = 5 * MINUTE_MS;
const MAX_OPEN_ORDERS = 200;
const UNIQUE_VIOLATION = "P2002";
const UNAUTHORIZED = "unauthorized";
const TIMED_OUT = "timed_out";

export interface OrderProgress {
  // sending: the service has not taken the order yet; silent: it took it, and how far it is cannot be learnt now
  phase: "sending" | "silent" | "queued" | "collecting";
  done: number;
  expected: number;
  isExpectedFinal: boolean;
  estimatedFinishAt: string | null;
  waiting: Collection["waiting"];
}

type AskedScope = Pick<PriceRequest, "quantities" | "isSiteQuantities" | "printOptions">;

export interface ProductPrices {
  // Whether a new collection can be asked for now
  canCollect: boolean;
  form: PriceForm;
  // The order still going, whoever made it; null: none
  order: (OrderProgress & { asked: AskedScope; createdAt: string }) | null;
  // Why the last order brought no prices; null: it did, or none was made
  failure: { code: string; finishedAt: string } | null;
  // What the last order that brought prices brought; null: none has
  prices: {
    collectedAt: string;
    isComplete: boolean;
    // The prices were there before the order: collected less than FRESH_SECONDS before it
    isReused: boolean;
    currency: string;
    isVatIncluded: boolean;
    scope: PriceGridScope;
    table: PriceTable;
  } | null;
}

export interface PriceLog {
  info(fields: object, message: string): void;
  warn(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export interface PriceOrdersService {
  // null: no such product, or one of a source whose prices are not collected on request
  read(modelId: number): Promise<ProductPrices | null>;
  // Makes an order unless the product has one still going, and reads the product then
  order(modelId: number, body: PriceRequestBody): Promise<ProductPrices | null>;
  // Takes every open order further: what the timer does while no page is open
  advanceAll(signal?: AbortSignal): Promise<void>;
}

type OpenOrder = CompetitorPriceOrder & { model: { code: string } };

const askedOf = ({ quantities, isSiteQuantities, printOptions }: CompetitorPriceOrder): AskedScope =>
  ({ quantities, isSiteQuantities, printOptions });

const waitingFor = (phase: "sending" | "silent"): OrderProgress =>
  ({ phase, done: 0, expected: 0, isExpectedFinal: false, estimatedFinishAt: null, waiting: null });

function progressOf(collection: Collection): OrderProgress {
  const { progress, isCollecting, estimatedFinishAt, waiting } = collection;
  return { phase: isCollecting ? "collecting" : "queued", ...progress, estimatedFinishAt, waiting };
}

export class PriceOrders implements PriceOrdersService {
  #reads = new Map<number, { atMs: number; progress: Promise<OrderProgress | null> }>();
  // What each open order's last read met, so that a service away for hours is one line in the log and not one a read
  #troubles = new Map<number, string>();
  #availability = { atMs: 0, isOnDemand: true };

  // client: undefined while the server's env names no collection service; the prices collected before are shown all the same
  constructor(
    private readonly db: PrismaClient,
    private readonly client: CollectionsClient | undefined,
    private readonly log: PriceLog,
    private readonly now: () => number = Date.now,
  ) {}

  async read(modelId: number): Promise<ProductPrices | null> {
    const product = await this.#product(modelId);
    if (!product) return null;
    const open = await this.#openOrder(modelId);
    const progress = open ? await this.#progress(open) : null;
    const [last, priced] = await Promise.all([
      this.db.competitorPriceOrder.findFirst({ where: { modelId, finishedAt: { not: null } }, orderBy: { createdAt: "desc" } }),
      this.db.competitorPriceOrder.findFirst({
        where: { modelId, snapshotId: { not: null } }, orderBy: { createdAt: "desc" }, include: { snapshot: true },
      }),
    ]);
    return {
      canCollect: product.isActive && this.#canCollect(),
      form: product.form,
      order: open && progress ? { ...progress, asked: askedOf(open), createdAt: open.createdAt.toISOString() } : null,
      failure: last?.finishedAt && last.errorCode !== null ? { code: last.errorCode, finishedAt: last.finishedAt.toISOString() } : null,
      prices: priced?.snapshot ? shownPrices(priced, priced.snapshot) : null,
    };
  }

  async order(modelId: number, body: PriceRequestBody): Promise<ProductPrices | null> {
    const product = await this.#product(modelId);
    if (!product) return null;
    if (!product.isActive || !this.client) throw new PriceRequestError("the prices of this product cannot be collected now");
    const { isRenewed, ...asked } = priceRequest(body, product.form);
    // One that ended in the service a moment ago makes room for the new one
    const open = await this.#openOrder(modelId);
    if (!open || await this.#progress(open) === null) {
      try {
        const order = await this.db.competitorPriceOrder.create({
          data: { modelId, idempotencyKey: randomUUID(), ...asked, maxAgeSeconds: isRenewed ? 0 : FRESH_SECONDS },
        });
        this.log.info({ orderId: order.id, modelId, ...asked, isRenewed }, "competitor prices: ordered");
      } catch (error) {
        // Another press was first, its order is shown
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== UNIQUE_VIOLATION) throw error;
      }
    }
    return this.read(modelId);
  }

  async advanceAll(signal?: AbortSignal): Promise<void> {
    if (!this.client) return;
    const orders = await this.db.competitorPriceOrder.findMany({
      where: { finishedAt: null }, orderBy: { createdAt: "asc" }, take: MAX_OPEN_ORDERS, include: { model: { select: { code: true } } },
    });
    for (const order of orders) {
      if (signal?.aborted) return;
      try {
        await this.#progress(order);
      } catch (error) {
        // The others go on
        this.log.error({ orderId: order.id, modelId: order.modelId, err: error }, "competitor prices: the order was not taken further");
      }
    }
  }

  async #product(modelId: number): Promise<{ isActive: boolean; form: PriceForm } | null> {
    const model = await this.db.productModel.findUnique({
      where: { id: modelId }, select: { isActive: true, printing: true, attributes: true, source: { select: { code: true } } },
    });
    return model?.source.code === PRICES_ON_REQUEST ? { isActive: model.isActive, form: priceForm(model.printing, model.attributes) } : null;
  }

  #openOrder(modelId: number): Promise<OpenOrder | null> {
    return this.db.competitorPriceOrder.findFirst({ where: { modelId, finishedAt: null }, include: { model: { select: { code: true } } } });
  }

  // As the service last said it, asked again behind the answer: a card never waits for it. Unknown counts as yes, since
  // an order the service will not take comes back with its reason
  #canCollect(): boolean {
    const { client, now } = this;
    if (!client) return false;
    if (now() - this.#availability.atMs > AVAILABILITY_MS) {
      this.#availability.atMs = now();
      client.isOnDemand().then((isOnDemand) => {
        this.#availability.isOnDemand = isOnDemand;
      }, (error: unknown) => {
        this.log.warn({ error: messageOf(error) }, "competitor prices: the service did not say whether it collects on request");
      });
    }
    return this.#availability.isOnDemand;
  }

  // null: the order is over. Reads within SHARED_READ_MS share one step
  #progress(order: OpenOrder): Promise<OrderProgress | null> {
    const atMs = this.now();
    for (const [id, read] of this.#reads) if (atMs - read.atMs >= SHARED_READ_MS) this.#reads.delete(id);
    const shared = this.#reads.get(order.id);
    if (shared) return shared.progress;
    const progress = this.#advance(order);
    this.#reads.set(order.id, { atMs, progress });
    return progress;
  }

  async #advance(order: OpenOrder): Promise<OrderProgress | null> {
    const isSent = order.serviceOrderId !== null;
    const isExpired = this.now() - order.createdAt.getTime() > (isSent ? ORDER_LIMIT_MS : SEND_LIMIT_MS);
    // One never taken is not sent late; one taken is read first, as its prices may be there
    if (isExpired && (!isSent || !this.client)) return this.#fail(order, TIMED_OUT);
    if (!this.client) return waitingFor(isSent ? "silent" : "sending");
    let current = order;
    try {
      const collection = await this.#collection(this.client, order);
      current = { ...order, serviceOrderId: collection.id };
      if (collection.finishedAt === null) {
        if (isExpired) return await this.#fail(current, TIMED_OUT);
        if (this.#troubles.delete(order.id)) this.log.info({ orderId: order.id }, "competitor prices: the service answers again");
        return progressOf(collection);
      }
      if (collection.snapshotId === null) return await this.#fail(current, collection.errorCode ?? "unknown", collection.errorMessage);
      return await this.#keep(this.client, current, collection.snapshotId);
    } catch (error) {
      if (!(error instanceof ScraperError)) throw error;
      return this.#stumble(current, error, isExpired);
    }
  }

  // An order the service took goes on there whatever is heard here, so only the service's word on the order ends it, and
  // not a key refused for a while. The next read asks again
  async #stumble(order: OpenOrder, error: ScraperError, isExpired: boolean): Promise<OrderProgress | null> {
    const isKeyRefused = error instanceof CollectionRefused && error.code === UNAUTHORIZED;
    if (error instanceof CollectionRefused && !(isKeyRefused && order.serviceOrderId !== null)) {
      return this.#fail(order, error.code, error.message);
    }
    if (isExpired) return this.#fail(order, isKeyRefused ? UNAUTHORIZED : TIMED_OUT, error.message);
    const trouble = isKeyRefused ? "the service refuses the key"
      : error instanceof CollectionUnavailable ? "the service does not answer" : "the service's answer cannot be read";
    if (this.#troubles.get(order.id) !== trouble) {
      this.#troubles.set(order.id, trouble);
      const { id: orderId, serviceOrderId } = order;
      this.log[error instanceof CollectionUnavailable ? "warn" : "error"]({ orderId, serviceOrderId, error: error.message }, `competitor prices: ${trouble}`);
    }
    return waitingFor(order.serviceOrderId === null ? "sending" : "silent");
  }

  async #collection(client: CollectionsClient, order: OpenOrder): Promise<Collection> {
    if (order.serviceOrderId !== null) return client.collection(order.serviceOrderId);
    const { idempotencyKey, modelId, maxAgeSeconds, model } = order;
    const collection = await client.order({ idempotencyKey, modelId, externalId: model.code, maxAgeSeconds, ...askedOf(order) });
    await this.db.competitorPriceOrder.updateMany({ where: { id: order.id }, data: { serviceOrderId: collection.id } });
    return collection;
  }

  // The grid into this database and the order closed with it, together
  async #keep(client: CollectionsClient, order: OpenOrder, serviceSnapshotId: number): Promise<null> {
    let snapshot: Snapshot;
    try {
      snapshot = await client.snapshot(serviceSnapshotId);
      if (snapshot.externalId !== order.model.code) throw new ScraperError("the snapshot is of another product");
      priceGrid(snapshot.grid);
    } catch (error) {
      if (!(error instanceof ScraperError) || error instanceof CollectionUnavailable || error instanceof CollectionRefused) throw error;
      // The snapshot never changes, so another read would bring the same
      return this.#fail(order, "unreadable", `snapshot ${serviceSnapshotId}: ${error.message}`);
    }
    const { id: orderId, modelId, serviceOrderId } = order;
    const { isComplete } = snapshot;
    const collectedAt = new Date(snapshot.collectedAt);
    const [grid] = JSON.parse(jsonParam([snapshot.grid])) as [Prisma.InputJsonObject];
    await this.db.$transaction(async (tx) => {
      const kept = await tx.competitorPriceSnapshot.upsert({
        // The update changes nothing: with an empty one Prisma reads and then inserts, and two steps at once collide
        where: { modelId_collectedAt: { modelId, collectedAt } }, update: { isComplete },
        create: { modelId, collectedAt, serviceSnapshotId, isComplete, grid }, select: { id: true },
      });
      await tx.competitorPriceOrder.updateMany({
        where: { id: orderId, finishedAt: null }, data: { snapshotId: kept.id, finishedAt: new Date(this.now()) },
      });
    });
    this.#troubles.delete(orderId);
    this.log.info({ orderId, modelId, serviceOrderId, serviceSnapshotId, isComplete }, "competitor prices: kept");
    return null;
  }

  // reason: what the service said, for the log; the code is what the screen has words for
  async #fail(order: OpenOrder, code: string, reason: string | null = null): Promise<null> {
    const { id: orderId, modelId, serviceOrderId } = order;
    const { count } = await this.db.competitorPriceOrder.updateMany({
      // serviceOrderId: a step that read the order before another one had it taken does not end it as never taken
      where: { id: orderId, finishedAt: null, serviceOrderId }, data: { errorCode: code, finishedAt: new Date(this.now()) },
    });
    this.#troubles.delete(orderId);
    // 0: a step beside this one was first
    if (count) this.log.warn({ orderId, modelId, serviceOrderId, code, reason }, "competitor prices: ended without prices");
    return null;
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function shownPrices(order: CompetitorPriceOrder, snapshot: { collectedAt: Date; isComplete: boolean; grid: unknown }):
  NonNullable<ProductPrices["prices"]> {
  const grid = priceGrid(snapshot.grid);
  return {
    collectedAt: snapshot.collectedAt.toISOString(),
    isComplete: snapshot.isComplete,
    isReused: snapshot.collectedAt < order.createdAt,
    currency: grid.currency,
    isVatIncluded: grid.isVatIncluded,
    scope: grid.scope,
    table: priceTable(grid),
  };
}
