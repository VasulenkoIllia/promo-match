// A competitor's prices on request (docs/integrations.md, «Збір цін на запит», owner's decisions 2026-12-23 and, for every
// competitor, 2026-12-28): a user asks for a product's prices, the collection service collects them for seconds or
// minutes, and the grid is copied into this database.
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
import { onlineDiscountOf } from "./online-discount.js";
import { GridTooLarge, priceGrid, type PriceGridScope, type PriceTable, priceTable } from "./price-grid.js";
import {
  type PriceForm, priceForm, type PriceRequest, priceRequest, type PriceRequestBody, PriceRequestError,
} from "./price-request.js";
import { gridGap, type GridGap, gridTerms, type GridTerms } from "./price-sites.js";
import { ScraperError } from "./scraper-api.js";
import { type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

// Prices collected this recently answer an order of the same or a narrower scope at once (owner's decision 2026-12-23)
const FRESH_SECONDS = 6 * 60 * 60;
const MINUTE_MS = 60_000;
// The service never answered: the user has long gone, and a visit to the site now would surprise
const SEND_LIMIT_MS = 10 * MINUTE_MS;
// The service holds up to 200 products of the project in its queue, up to some 30 minutes each, and each site has a line
// of its own; past this the order is lost
const ORDER_LIMIT_MS = 48 * 60 * MINUTE_MS;
// The tabs that watch one order and the timer share a read of the service, which itself renews the progress every 30 s
const SHARED_READ_MS = 4_000;
// The timer asks again no sooner for an order whose last read failed: a service that is away gains nothing by its pace
const FAILED_READ_WAIT_MS = 30_000;
const AVAILABILITY_MS = 5 * MINUTE_MS;
const MAX_OPEN_ORDERS = 200;
const UNIQUE_VIOLATION = "P2002";
const UNAUTHORIZED = "unauthorized";
const TIMED_OUT = "timed_out";
const SOURCE_DISABLED = "source_disabled";
// This app's own codes beside the service's: the prices are there and cannot be shown, which is for a developer to mend
const TOO_LARGE = "too_large";
const UNREADABLE = "unreadable";
const KEY_REFUSED = "the service refuses the key";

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

// The row of a new order, with a key of its own. isRenewed: a new collection whatever was collected a moment ago
export function newOrder(modelId: number, asked: AskedScope, isRenewed: boolean): Prisma.CompetitorPriceOrderUncheckedCreateInput {
  return { modelId, idempotencyKey: randomUUID(), ...asked, maxAgeSeconds: isRenewed ? 0 : FRESH_SECONDS };
}

export interface ProductPrices {
  // Whether a new collection can be asked for now
  canCollect: boolean;
  form: PriceForm;
  // The order still going, whoever made it; null: none
  order: (OrderProgress & { asked: AskedScope; createdAt: string }) | null;
  // Why the last order brought no prices; null: it did, or none was made
  failure: { code: string; finishedAt: string } | null;
  // What the last order that brought prices brought; null: none has; absent: the reader follows the order still going
  // and has them, and until it ends they stay the same
  prices?: {
    collectedAt: string;
    isComplete: boolean;
    // The prices were there before the order: collected less than FRESH_SECONDS before it
    isReused: boolean;
    // Why it is not whole; null: it is
    gap: GridGap | null;
    currency: string;
    isVatIncluded: boolean;
    // What a price holds beside the product; null: the grid does not say
    terms: GridTerms | null;
    // The competitor's discount on an order placed online, which the table's second prices are less; null: it gives none
    onlinePercent: number | null;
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
  // null: no such product, or not a competitor's. following: createdAt of the order the reader has read the prices with
  read(modelId: number, following?: string): Promise<ProductPrices | null>;
  // Makes an order unless the product has one still going, and reads the product then
  order(modelId: number, body: PriceRequestBody): Promise<ProductPrices | null>;
  // Takes every open order further: what the timer does while no page is open. Settles with whether there was one
  advanceAll(signal?: AbortSignal): Promise<boolean>;
}

export type CollectedSources = Partial<Record<CompetitorCode, string>>;

export interface PriceCollector {
  client: CollectionsClient;
  // The source of each competitor in the service, read on each use: one set or changed needs no restart
  sources: () => Promise<CollectedSources>;
}

// What names a product in the service: the number of its record, which is the model's code unless the site has a number of
// its own for people (competitor-d and competitor-g)
const ORDERED_MODEL = { code: true, externalId: true, source: { select: { code: true } } } as const;
type OrderedModel = Prisma.ProductModelGetPayload<{ select: typeof ORDERED_MODEL }>;
const serviceIdOf = ({ code, externalId }: OrderedModel): string => externalId ?? code;

type OpenOrder = CompetitorPriceOrder & { model: OrderedModel };

interface Product {
  code: CompetitorCode;
  isActive: boolean;
  form: PriceForm;
  onlinePercent: number | null;
}

const askedOf = ({ quantities, isSiteQuantities, printOptions }: CompetitorPriceOrder): AskedScope =>
  ({ quantities, isSiteQuantities, printOptions });

const waitingFor = (phase: "sending" | "silent"): OrderProgress =>
  ({ phase, done: 0, expected: 0, isExpectedFinal: false, estimatedFinishAt: null, waiting: null });

function progressOf(collection: Collection): OrderProgress {
  const { progress, isCollecting, estimatedFinishAt, waiting } = collection;
  return { phase: isCollecting ? "collecting" : "queued", ...progress, estimatedFinishAt, waiting };
}

export class PriceOrders implements PriceOrdersService {
  #reads = new Map<number, { atMs: number; isOver: boolean; progress: Promise<OrderProgress | null> }>();
  // What each open order's last read met, so that a service away for hours is one line in the log and not one a read
  #troubles = new Map<number, string>();
  // When the last read of an open order failed
  #failedAtMs = new Map<number, number>();
  // How far each open order is, by its last read; none of one whose last read failed, or before the timer's first run
  #known = new Map<number, OrderProgress>();
  // The sources the service collects on request, as it last said; null: it has not yet
  #availability: { atMs: number; sources: Set<string> | null } = { atMs: 0, sources: null };
  // The competitors whose settings name a source the service does not collect, as last logged
  #uncollected = "";

  // collector: undefined while the server's env names no collection service; the prices collected before are shown all the same
  constructor(
    private readonly db: PrismaClient,
    private readonly collector: PriceCollector | undefined,
    private readonly log: PriceLog,
    private readonly now: () => number = Date.now,
  ) {}

  async read(modelId: number, following?: string): Promise<ProductPrices | null> {
    const product = await this.#product(modelId);
    if (!product) return null;
    const open = await this.#openOrder(modelId);
    const progress = open ? await this.#progress(open) : null;
    const order = open && progress ? { ...progress, asked: askedOf(open), createdAt: open.createdAt.toISOString() } : null;
    const [last, priced] = await Promise.all([
      this.db.competitorPriceOrder.findFirst({ where: { modelId, finishedAt: { not: null } }, orderBy: { createdAt: "desc" } }),
      // A table may be megabytes, and a screen follows an order for minutes, every few seconds
      order && order.createdAt === following ? undefined : this.db.competitorPriceOrder.findFirst({
        where: { modelId, snapshotId: { not: null } }, orderBy: { createdAt: "desc" }, include: { snapshot: true },
      }),
    ]);
    return {
      canCollect: product.isActive && await this.#canCollect(product.code),
      form: product.form,
      order,
      failure: last?.finishedAt && last.errorCode !== null ? { code: last.errorCode, finishedAt: last.finishedAt.toISOString() } : null,
      ...(priced === undefined ? {} : { prices: priced?.snapshot ? shownPrices(product, priced, priced.snapshot) : null }),
    };
  }

  async order(modelId: number, body: PriceRequestBody): Promise<ProductPrices | null> {
    const product = await this.#product(modelId);
    if (!product) return null;
    if (!product.isActive || !(await this.collector?.sources())?.[product.code]) {
      throw new PriceRequestError("the prices of this product cannot be collected now");
    }
    const { isRenewed, ...asked } = priceRequest(body, product.form, product.code);
    // One that ended in the service a moment ago makes room for the new one
    const open = await this.#openOrder(modelId);
    if (!open || await this.#progress(open) === null) {
      try {
        const order = await this.db.competitorPriceOrder.create({ data: newOrder(modelId, asked, isRenewed) });
        this.log.info({ orderId: order.id, modelId, ...asked, isRenewed }, "competitor prices: ordered");
      } catch (error) {
        // Another press was first, its order is shown
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== UNIQUE_VIOLATION) throw error;
      }
    }
    return this.read(modelId);
  }

  // For the comparisons' queue (src/price-comparisons/collection.ts): whether this competitor's prices can be ordered now
  canCollect(code: CompetitorCode): Promise<boolean> {
    return this.#canCollect(code);
  }

  // Sends an order the queue has made, rather than leave it to the timer's next step; the order's row says how it went
  async send(orderId: number): Promise<void> {
    const order = await this.db.competitorPriceOrder.findFirst({
      where: { id: orderId, finishedAt: null }, include: { model: { select: ORDERED_MODEL } },
    });
    if (order) await this.#progress(order);
  }

  // For the same queue: what the last read of an open order met; null: the service answered, or it was not read yet
  troubleOf(orderId: number): "refused" | "silent" | null {
    const trouble = this.#troubles.get(orderId);
    if (trouble === undefined) return null;
    return trouble === KEY_REFUSED ? "refused" : "silent";
  }

  // For the same queue: how far an open order is by its last read, with no read of its own; null: not known now
  lastProgress(orderId: number): OrderProgress | null {
    return this.#known.get(orderId) ?? null;
  }

  // With no collection service in the env too: an order made before ends past its limit, and a comparison's run with it
  async advanceAll(signal?: AbortSignal): Promise<boolean> {
    const orders = await this.db.competitorPriceOrder.findMany({
      where: { finishedAt: null }, orderBy: { createdAt: "asc" }, take: MAX_OPEN_ORDERS, include: { model: { select: ORDERED_MODEL } },
    });
    for (const order of orders) {
      if (signal?.aborted) break;
      const failedAtMs = this.#failedAtMs.get(order.id);
      if (failedAtMs !== undefined && this.now() - failedAtMs < FAILED_READ_WAIT_MS) continue;
      try {
        await this.#progress(order);
      } catch (error) {
        this.#setFailed(order.id);
        // The others go on
        this.log.error({ orderId: order.id, modelId: order.modelId, err: error }, "competitor prices: the order was not taken further");
      }
    }
    return orders.length > 0;
  }

  async #product(modelId: number): Promise<Product | null> {
    const model = await this.db.productModel.findUnique({
      where: { id: modelId },
      select: {
        isActive: true, printing: true, attributes: true,
        source: { select: { code: true, settings: { select: { discountPercent: true } } } },
      },
    });
    if (!model || !isCompetitorCode(model.source.code)) return null;
    const { isActive, printing, attributes, source: { code, settings } } = model;
    const steps = await this.db.price.groupBy({
      by: ["minQuantity"], where: { kind: "catalog", isActive: true, variant: { modelId, isActive: true } },
    });
    return {
      code, isActive, form: priceForm({ code, printing, attributes, priceQuantities: steps.map((step) => step.minQuantity) }),
      onlinePercent: onlineDiscountOf(code, settings?.discountPercent ?? null),
    };
  }

  #openOrder(modelId: number): Promise<OpenOrder | null> {
    return this.db.competitorPriceOrder.findFirst({ where: { modelId, finishedAt: null }, include: { model: { select: ORDERED_MODEL } } });
  }

  // As the service last said it, asked again behind the answer: a card never waits for it. Unknown counts as yes, since
  // an order the service will not take comes back with its reason
  async #canCollect(code: CompetitorCode): Promise<boolean> {
    const { collector, now } = this;
    const named = await collector?.sources();
    const source = named?.[code];
    if (!collector || !named || !source) return false;
    if (now() - this.#availability.atMs > AVAILABILITY_MS) {
      this.#availability.atMs = now();
      collector.client.onDemandSources().then((sources) => {
        this.#availability.sources = sources;
        this.#logUncollected(named, sources);
      }, (error: unknown) => {
        this.log.warn({ error: messageOf(error) }, "competitor prices: the service did not say whether it collects on request");
      });
    }
    return this.#availability.sources?.has(source) ?? true;
  }

  // A name mistyped in the settings, or a source off in the service: the card has no button then, and only this says why
  #logUncollected(named: CollectedSources, collected: Set<string>): void {
    const uncollected = Object.entries(named).filter(([, source]) => !collected.has(source)).map(([code]) => code).join(", ");
    if (uncollected && uncollected !== this.#uncollected) {
      this.log.warn({ uncollected }, "competitor prices: the service has no such source or does not collect it on request");
    }
    this.#uncollected = uncollected;
  }

  // null: the env names no service, or the settings no source of this competitor any more
  async #collectorOf({ model }: OpenOrder): Promise<{ client: CollectionsClient; source: string } | null> {
    const { code } = model.source;
    const source = isCompetitorCode(code) ? (await this.collector?.sources())?.[code] : undefined;
    return this.collector && source ? { client: this.collector.client, source } : null;
  }

  // null: the order is over. Reads within SHARED_READ_MS share one step, and one under way is shared until it ends
  #progress(order: OpenOrder): Promise<OrderProgress | null> {
    const atMs = this.now();
    for (const [id, read] of this.#reads) if (read.isOver && atMs - read.atMs >= SHARED_READ_MS) this.#reads.delete(id);
    const shared = this.#reads.get(order.id);
    if (shared) return shared.progress;
    const read = { atMs, isOver: false, progress: this.#advance(order) };
    const end = () => { read.isOver = true; };
    read.progress.then(end, end);
    this.#reads.set(order.id, read);
    return read.progress;
  }

  async #advance(order: OpenOrder): Promise<OrderProgress | null> {
    const isSent = order.serviceOrderId !== null;
    const isExpired = this.now() - order.createdAt.getTime() > (isSent ? ORDER_LIMIT_MS : SEND_LIMIT_MS);
    const collector = await this.#collectorOf(order);
    // One never taken is not sent late; one taken is read first, as its prices may be there
    if (isExpired && (!isSent || !collector)) return this.#fail(order, collector ? TIMED_OUT : SOURCE_DISABLED);
    if (!collector) {
      this.#logTrouble(order, "error", "the settings name no source for an open order");
      return waitingFor(isSent ? "silent" : "sending");
    }
    const { client, source } = collector;
    let current = order;
    try {
      const collection = await this.#collection(client, source, order);
      current = { ...order, serviceOrderId: collection.id };
      if (collection.finishedAt === null) {
        if (isExpired) return await this.#fail(current, TIMED_OUT);
        if (this.#troubles.delete(order.id)) this.log.info({ orderId: order.id }, "competitor prices: the service answers again");
        this.#failedAtMs.delete(order.id);
        const progress = progressOf(collection);
        this.#known.set(order.id, progress);
        return progress;
      }
      if (collection.snapshotId === null) return await this.#fail(current, collection.errorCode ?? "unknown", collection.errorMessage);
      return await this.#keep(client, source, current, collection.snapshotId);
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
    const trouble = isKeyRefused ? KEY_REFUSED
      : error instanceof CollectionUnavailable ? "the service does not answer" : "the service's answer cannot be read";
    this.#logTrouble(order, error instanceof CollectionUnavailable ? "warn" : "error", trouble, { error: error.message });
    return waitingFor(order.serviceOrderId === null ? "sending" : "silent");
  }

  // The order is over
  #forget(orderId: number): void {
    this.#troubles.delete(orderId);
    this.#failedAtMs.delete(orderId);
    this.#known.delete(orderId);
  }

  // What was known of the order before may not be so any more
  #setFailed(orderId: number): void {
    this.#failedAtMs.set(orderId, this.now());
    this.#known.delete(orderId);
  }

  #logTrouble({ id: orderId, serviceOrderId }: OpenOrder, level: "warn" | "error", trouble: string, fields: object = {}): void {
    this.#setFailed(orderId);
    if (this.#troubles.get(orderId) === trouble) return;
    this.#troubles.set(orderId, trouble);
    this.log[level]({ orderId, serviceOrderId, ...fields }, `competitor prices: ${trouble}`);
  }

  async #collection(client: CollectionsClient, source: string, order: OpenOrder): Promise<Collection> {
    if (order.serviceOrderId !== null) return client.collection(order.serviceOrderId);
    const { idempotencyKey, modelId, maxAgeSeconds, model } = order;
    const collection = await client.order({ idempotencyKey, modelId, source, externalId: serviceIdOf(model), maxAgeSeconds, ...askedOf(order) });
    await this.db.competitorPriceOrder.updateMany({ where: { id: order.id }, data: { serviceOrderId: collection.id } });
    return collection;
  }

  // The grid into this database and the order closed with it, together
  async #keep(client: CollectionsClient, source: string, order: OpenOrder, serviceSnapshotId: number): Promise<null> {
    let snapshot: Snapshot;
    try {
      snapshot = await client.snapshot(serviceSnapshotId);
      if (snapshot.source !== source || snapshot.externalId !== serviceIdOf(order.model)) {
        throw new ScraperError("the snapshot is of another product");
      }
      priceGrid(snapshot.grid);
    } catch (error) {
      if (!(error instanceof ScraperError) || error instanceof CollectionUnavailable || error instanceof CollectionRefused) throw error;
      // The snapshot never changes, so another read would bring the same
      return this.#fail(order, error instanceof GridTooLarge ? TOO_LARGE : UNREADABLE, `snapshot ${serviceSnapshotId}: ${error.message}`);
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
    this.#forget(orderId);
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
    this.#forget(orderId);
    // 0: a step beside this one was first
    const level = code === TOO_LARGE || code === UNREADABLE ? "error" : "warn";
    if (count) this.log[level]({ orderId, modelId, serviceOrderId, code, reason }, "competitor prices: ended without prices");
    return null;
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function shownPrices({ code, onlinePercent }: Product, order: CompetitorPriceOrder,
  snapshot: { collectedAt: Date; isComplete: boolean; grid: unknown }): NonNullable<ProductPrices["prices"]> {
  const grid = priceGrid(snapshot.grid);
  return {
    collectedAt: snapshot.collectedAt.toISOString(),
    isComplete: snapshot.isComplete,
    isReused: snapshot.collectedAt < order.createdAt,
    gap: gridGap(code, snapshot.isComplete, grid),
    currency: grid.currency,
    isVatIncluded: grid.isVatIncluded,
    terms: gridTerms(code, grid),
    onlinePercent,
    scope: grid.scope,
    table: priceTable(grid, onlinePercent),
  };
}
