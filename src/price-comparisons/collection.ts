// «Зібрати всі ціни» of a comparison (docs/integrations.md, «Збір для порівняння»; owner's decisions 2026-12-29 and
// 2026-12-30): a run asks the collection service for every competitor's page of the comparison that lacks a price, a few
// of a site at a time. The queue is the app's own, in its database: the service refuses orders past its limit, and an
// order it does not take is given up in minutes (src/competitors/price-orders.ts). A run goes on without its page and
// over a restart, and what was not ordered yet can be stopped.
// Every step may run twice, in two copies of the app during a deploy, with one result: the order is made and tied to its
// page in one transaction, a copy at a time, and a product never has two orders going.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { SHOWN_LANGUAGES } from "../catalog/shown-texts.js";
import { newOrder, type OrderProgress, type PriceLog, type PriceOrders } from "../competitors/price-orders.js";
import { isCompetitorCode } from "../competitors/supplier-codes.js";
import { prismaCode } from "../own-products/store.js";
import { isRecord } from "../suppliers/normalize.js";
import { pagesToCollect, sitesToCollect } from "./collection-plan.js";
import { type OpenPage, secondsLeft, SITE_TAKEN, type SiteHold, siteHold, siteNow, type SiteNow } from "./collection-progress.js";
import { ComparisonNotFound, NothingToCollect } from "./errors.js";
import { readTable } from "./table.js";

// Of one site, the orders of the products' cards among them: as many pages of a site as the service reads at once (owner's
// decision 2026-12-30, after 3 the same day). A card's order made meanwhile waits for the first of them to end, and at a
// site read a page at a time (competitor-g) for all
export const MAX_ORDERS_A_SITE = 5;
const MINUTE_MS = 60_000;
// The service had no room, or did not take the key: asked again after it, with one order
const PAUSE_MS = 2 * MINUTE_MS;
// An order this old and not taken: the service does not answer, rather than is just being asked
const SILENT_MS = MINUTE_MS / 2;
// As an order's own limit: past it a visit to the sites would surprise whoever started the run
const RUN_LIMIT_MS = 48 * 60 * MINUTE_MS;
// Orders of one page the service may leave unanswered to their end, 10 minutes each: a page it can never answer for ends
// with that, and the others go on
const MAX_UNANSWERED = 3;
// No other lock of this database uses it (src/search/journal-store.ts has the other)
const QUEUE_LOCK_KEY = 20_261_230;
const UNIQUE_VIOLATION = "P2002";
const UNAUTHORIZED = "unauthorized";
const SOURCE_DISABLED = "source_disabled";
const TIMED_OUT = "timed_out";
// An order the service never took ended by one of these: it says nothing of the product, whose page goes back to the queue
const TOO_MANY = "too_many_active_targets";
const NOT_TAKEN: string[] = [TOO_MANY, UNAUTHORIZED, TIMED_OUT];

// What holds a run up: busy, the service has no room; refused, it does not take the app's key; silent, it does not answer
export type QueuePause = "busy" | "refused" | "silent";

export interface CollectionSite {
  code: string;
  pages: number;
  done: number;
  collecting: number;
  // Not ordered yet; of a stopped run, never to be
  waiting: number;
  // Of the pages being read this moment; null: none is, or how far it is is not known yet
  now: SiteNow | null;
  // Why none is being read though some are to be; null: one is, or it is not known
  hold: SiteHold | null;
  // reason: the code src/competitors/price-orders.ts ends an order with
  failures: { modelId: number; name: string; reason: string }[];
}

export interface CollectionRun {
  id: number;
  quantities: number[];
  // ISO
  createdAt: string;
  stoppedAt: string | null;
  // null: some of its pages wait or are being collected
  finishedAt: string | null;
  // null: nothing does
  pause: QueuePause | null;
  // About how long the rest takes; null: it is over, or there is nothing to count by
  leftSeconds: number | null;
  // By code
  sites: CollectionSite[];
}

export interface PriceCollectionsService {
  // The last run of the comparison; null: it had none
  read(comparisonId: number): Promise<CollectionRun | null>;
  // The run started, or the one going, whoever started it. ComparisonNotFound; NothingToCollect
  start(comparisonId: number): Promise<CollectionRun | null>;
  // Orders no more of it; what the service has goes on to its end, as it cannot be called back
  stop(comparisonId: number): Promise<CollectionRun | null>;
  // Orders what there is room for: the timer's step, after it has taken the open orders further. Settles with whether a
  // run was going
  step(signal?: AbortSignal): Promise<boolean>;
}

// An item's row, with its order's
export interface ItemRow {
  errorCode: string | null;
  order: { createdAt: Date; finishedAt: Date | null; serviceOrderId: number | null; errorCode: string | null } | null;
}

type ItemState = "waiting" | "collecting" | "done" | { reason: string };

export function itemState({ errorCode, order }: ItemRow): ItemState {
  if (errorCode !== null) return { reason: errorCode };
  if (!order) return "waiting";
  if (order.finishedAt === null) return "collecting";
  if (order.errorCode === null) return "done";
  return isNotTaken(order) ? "waiting" : { reason: order.errorCode };
}

// The service refused the order for its own reasons or never answered, so the page is to be asked for again
const isNotTaken = ({ serviceOrderId, errorCode }: NonNullable<ItemRow["order"]>): boolean =>
  serviceOrderId === null && errorCode !== null && NOT_TAKEN.includes(errorCode);

// What a page goes back to the queue with after an order the service did not take. Only an unanswered one counts: no room
// and a refused key are of the service as a whole
function returnedPage(unanswered: number, errorCode: string | null): Prisma.PriceCollectionItemUncheckedUpdateManyInput {
  if (errorCode !== TIMED_OUT) return { orderId: null };
  const unansweredOrders = unanswered + 1;
  return { orderId: null, unansweredOrders, ...(unansweredOrders >= MAX_UNANSWERED ? { errorCode: TIMED_OUT } : {}) };
}

interface PageRow extends ItemRow {
  orderId: number | null;
  modelId: number;
  model: { code: string; name: unknown; sourceId: number; source: { code: string } };
}

// As the table names the page (shownText)
function nameOf({ code, name }: PageRow["model"]): string {
  const texts = isRecord(name) ? SHOWN_LANGUAGES.map((language) => name[language]) : [];
  return texts.find((text) => typeof text === "string") ?? code;
}

// What the pages of a run are shown with beside their own rows
export interface RunFacts {
  isStopped: boolean;
  progressOf: (orderId: number) => OrderProgress | null;
  // The site of each product with an order going, whoever made it
  open: ReadonlyMap<number, number>;
}

const isOpen = (item: PageRow): boolean => itemState(item) === "collecting";

function openPages(items: PageRow[], { progressOf }: RunFacts): OpenPage[] {
  return items.filter(isOpen).flatMap(({ orderId, order }) =>
    (orderId !== null && order ? [{ createdAtMs: order.createdAt.getTime(), progress: progressOf(orderId) }] : []));
}

const bySite = (items: PageRow[]): [string, PageRow[]][] =>
  [...Map.groupBy(items, (item) => item.model.source.code)].sort(([left], [right]) => (left < right ? -1 : 1));

export function collectionSites(items: PageRow[], facts: RunFacts): CollectionSite[] {
  return bySite(items).map(([code, own]) => {
    const states = own.map((item) => ({ item, state: itemState(item) }));
    const waiting = states.flatMap(({ item, state }) => (state === "waiting" ? [{ modelId: item.modelId, sourceId: item.model.sourceId }] : []));
    const count = (asked: ItemState) => states.filter(({ state }) => state === asked).length;
    const open = openPages(own, facts);
    // Not one of them can be ordered: other orders have the site, or the very products
    const isTaken = !facts.isStopped && !open.length && waiting.length > 0 && !nextPage(waiting, facts.open);
    return {
      code, pages: own.length, done: count("done"), collecting: count("collecting"), waiting: waiting.length,
      now: siteNow(open), hold: isTaken ? { reason: SITE_TAKEN, resumeAfter: null } : siteHold(open),
      failures: states.flatMap(({ item, state }) =>
        (typeof state === "object" ? [{ modelId: item.modelId, name: nameOf(item.model), reason: state.reason }] : [])),
    };
  });
}

// null: the end of some site's pages cannot be told
export function runSecondsLeft(items: PageRow[], facts: RunFacts, nowMs: number): number | null {
  return secondsLeft(bySite(items).map(([, own]) => {
    const ownOpen = new Set(own.filter(isOpen).map((item) => item.modelId));
    const others = [...facts.open].filter(([modelId, sourceId]) => sourceId === own[0]?.model.sourceId && !ownOpen.has(modelId));
    return {
      open: openPages(own, facts),
      waiting: facts.isStopped ? 0 : own.filter((item) => itemState(item) === "waiting").length,
      tookMs: own.flatMap(({ order }) => (order?.finishedAt && order.errorCode === null ? [order.finishedAt.getTime() - order.createdAt.getTime()] : [])),
      places: MAX_ORDERS_A_SITE - others.length,
    };
  }), nowMs);
}

export interface WaitingPage {
  id: number;
  modelId: number;
  quantities: number[];
  sourceId: number;
}

// The first page there is room for: its site has fewer than MAX_ORDERS_A_SITE orders going, and its product none.
// waiting: in their order; open: the site of each product with an order going, whoever made it
export function nextPage<Page extends Pick<WaitingPage, "modelId" | "sourceId">>(waiting: Page[], open: ReadonlyMap<number, number>):
  Page | undefined {
  const orders = Map.groupBy(open.values(), (sourceId) => sourceId);
  return waiting.find(({ modelId, sourceId }) => !open.has(modelId) && (orders.get(sourceId)?.length ?? 0) < MAX_ORDERS_A_SITE);
}

const GOING = { stoppedAt: null, finishedAt: null } as const;
const WAITING = { orderId: null, errorCode: null } as const;
// Those whose orders went unanswered last: otherwise one of them would be the first again and again
const QUEUE_ORDER = [{ unansweredOrders: "asc" }, { id: "asc" }] satisfies Prisma.PriceCollectionItemOrderByWithRelationInput[];
const ITEM_ORDER = { select: { createdAt: true, finishedAt: true, serviceOrderId: true, errorCode: true } } as const;

export class PriceCollections implements PriceCollectionsService {
  // wake: starts the timer's step at once, so a run does not begin with half a minute of nothing
  constructor(
    private readonly db: PrismaClient,
    private readonly orders: Pick<PriceOrders, "canCollect" | "send" | "troubleOf" | "lastProgress">,
    private readonly log: PriceLog,
    private readonly wake: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  async read(comparisonId: number): Promise<CollectionRun | null> {
    const run = await this.db.priceCollectionRun.findFirst({
      where: { comparisonId }, orderBy: { id: "desc" },
      include: {
        items: {
          orderBy: { id: "asc" },
          include: { order: ITEM_ORDER, model: { select: { code: true, name: true, sourceId: true, source: { select: { code: true } } } } },
        },
      },
    });
    if (!run) return null;
    const { id, quantities, createdAt, stoppedAt, finishedAt, items } = run;
    const isStopped = stoppedAt !== null;
    const pause = finishedAt ? null : await this.#pauseOf(items, isStopped);
    const facts: RunFacts = {
      isStopped, progressOf: (orderId) => this.orders.lastProgress(orderId), open: finishedAt ? new Map() : await this.#openOrders(this.db),
    };
    return {
      id, quantities, createdAt: createdAt.toISOString(), stoppedAt: stoppedAt?.toISOString() ?? null,
      finishedAt: finishedAt?.toISOString() ?? null, pause,
      leftSeconds: pause ? null : runSecondsLeft(items, facts, this.now()),
      sites: collectionSites(items, facts),
    };
  }

  // The site of each product with an order going, a card's too
  async #openOrders(db: Pick<Prisma.TransactionClient, "competitorPriceOrder">): Promise<Map<number, number>> {
    const open = await db.competitorPriceOrder.findMany({
      where: { finishedAt: null }, select: { modelId: true, model: { select: { sourceId: true } } },
    });
    return new Map(open.map(({ modelId, model }) => [modelId, model.sourceId]));
  }

  // A page not ordered yet, or whose order the service has not taken, is held up by what holds the queue; one it has
  // taken, by what the last read of its order met
  async #pauseOf(items: PageRow[], isStopped: boolean): Promise<QueuePause | null> {
    const open = items.flatMap(({ orderId, order }) => (orderId !== null && order?.finishedAt === null ? [{ orderId, isTaken: order.serviceOrderId !== null }] : []));
    const isQueued = open.some((order) => !order.isTaken) || (!isStopped && items.some((item) => itemState(item) === "waiting"));
    const pause = isQueued ? await this.#pause(SILENT_MS) : null;
    if (pause) return pause;
    const troubles = open.map(({ orderId, isTaken }) => (isTaken ? this.orders.troubleOf(orderId) : null));
    return troubles.find((trouble) => trouble !== null) ?? null;
  }

  async start(comparisonId: number): Promise<CollectionRun | null> {
    if (await this.db.priceCollectionRun.findFirst({ where: { comparisonId, ...GOING }, select: { id: true } })) return this.read(comparisonId);
    const table = await readTable(this.db, comparisonId, this.log);
    if (!table) throw new ComparisonNotFound("no such comparison");
    const missing = pagesToCollect(table.rows, this.now());
    const sites = await sitesToCollect(missing, (code) => this.orders.canCollect(code));
    const pages = missing.filter((page) => sites.some((site) => site.code === page.code && site.canCollect));
    if (!pages.length) throw new NothingToCollect("no price of the comparison is to be collected");
    const { quantities } = table;
    try {
      const run = await this.db.priceCollectionRun.create({
        data: { comparisonId, quantities, items: { createMany: { data: pages.map(({ modelId }) => ({ modelId })) } } }, select: { id: true },
      });
      this.log.info({ runId: run.id, comparisonId, pages: pages.length, quantities }, "price comparisons: a collection started");
      this.wake();
    } catch (error) {
      // Another press was first, its run is shown
      if (prismaCode(error) !== UNIQUE_VIOLATION) throw error;
    }
    return this.read(comparisonId);
  }

  async stop(comparisonId: number): Promise<CollectionRun | null> {
    const { count } = await this.#withQueue((tx) =>
      tx.priceCollectionRun.updateMany({ where: { comparisonId, ...GOING }, data: { stoppedAt: new Date(this.now()) } }));
    if (count) {
      this.log.info({ comparisonId }, "price comparisons: a collection stopped");
      await this.#settle();
    }
    return this.read(comparisonId);
  }

  async step(signal?: AbortSignal): Promise<boolean> {
    if (!await this.db.priceCollectionRun.findFirst({ where: { finishedAt: null }, select: { id: true } })) return false;
    await this.#settle();
    await this.#stopOverdue();
    await this.#endUncollected();
    // Why the service took none is in the log of the orders themselves
    while (!signal?.aborted && await this.#pause(0) === null) {
      const next = await this.#orderNext();
      if (next === "none") break;
      if (next !== "taken") await this.orders.send(next.orderId);
    }
    await this.#settle();
    return true;
  }

  // One at a time changes what waits, a stop and the other copy of the app included: each would otherwise count the room
  // before the other's order, or end a run whose next page is being ordered
  #withQueue<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUEUE_LOCK_KEY}::bigint)`;
      return work(tx);
    });
  }

  // Makes the order of the next page, tied to it. taken: its product was ordered from its card at this very moment, so
  // another page is next
  async #orderNext(): Promise<{ orderId: number } | "none" | "taken"> {
    try {
      return await this.#withQueue(async (tx) => {
        const waiting = await tx.priceCollectionItem.findMany({
          where: { ...WAITING, run: GOING }, orderBy: QUEUE_ORDER,
          select: { id: true, modelId: true, run: { select: { quantities: true } }, model: { select: { sourceId: true } } },
        });
        const next = nextPage(waiting.map(({ id, modelId, run, model }) => ({ id, modelId, quantities: run.quantities, sourceId: model.sourceId })),
          await this.#openOrders(tx));
        if (!next) return "none";
        const { modelId, quantities } = next;
        // The comparison's quantities alone (owner's decision 2026-12-30), and every printing: another choice of it needs no visit
        const { id: orderId } = await tx.competitorPriceOrder.create({
          data: newOrder(modelId, { quantities, isSiteQuantities: false, printOptions: [] }, false), select: { id: true },
        });
        await tx.priceCollectionItem.update({ where: { id: next.id }, data: { orderId }, select: { id: true } });
        this.log.info({ orderId, modelId, quantities }, "price comparisons: a page ordered");
        return { orderId };
      });
    } catch (error) {
      if (prismaCode(error) === UNIQUE_VIOLATION) return "taken";
      throw error;
    }
  }

  // Why nothing is to be ordered now, out of the orders themselves, a card's too: one the service refused moments ago for
  // its own reasons, or one it has not taken for silentMs
  async #pause(silentMs: number): Promise<QueuePause | null> {
    const nowMs = this.now();
    const order = await this.db.competitorPriceOrder.findFirst({
      where: {
        serviceOrderId: null,
        OR: [
          { finishedAt: null, createdAt: { lte: new Date(nowMs - silentMs) } },
          { errorCode: { in: [TOO_MANY, UNAUTHORIZED] }, finishedAt: { gt: new Date(nowMs - PAUSE_MS) } },
        ],
      },
      orderBy: { id: "desc" }, select: { errorCode: true },
    });
    if (!order) return null;
    return order.errorCode === null ? "silent" : order.errorCode === UNAUTHORIZED ? "refused" : "busy";
  }

  // The pages of a site whose prices cannot be collected any more end with that reason rather than hold their run open
  async #endUncollected(): Promise<void> {
    const waiting = await this.db.priceCollectionItem.findMany({
      where: { ...WAITING, run: GOING }, select: { id: true, model: { select: { source: { select: { code: true } } } } },
    });
    for (const [code, own] of Map.groupBy(waiting, (item) => item.model.source.code)) {
      if (isCompetitorCode(code) && await this.orders.canCollect(code)) continue;
      const { count } = await this.#withQueue((tx) => tx.priceCollectionItem.updateMany({
        where: { id: { in: own.map((item) => item.id) }, ...WAITING }, data: { errorCode: SOURCE_DISABLED },
      }));
      this.log.warn({ code, pages: count }, "price comparisons: the prices of this competitor cannot be collected now");
    }
  }

  async #stopOverdue(): Promise<void> {
    const overdue = { ...GOING, createdAt: { lt: new Date(this.now() - RUN_LIMIT_MS) } };
    const { count } = await this.#withQueue(async (tx) => {
      // Nobody pressed «Зупинити», so the pages left say why
      await tx.priceCollectionItem.updateMany({ where: { ...WAITING, run: overdue }, data: { errorCode: TIMED_OUT } });
      return tx.priceCollectionRun.updateMany({ where: overdue, data: { stoppedAt: new Date(this.now()) } });
    });
    if (count) this.log.warn({ runs: count }, "price comparisons: a collection was stopped, it went on for too long");
  }

  // The pages whose order the service did not take go back to the queue, and a run with nothing left to wait for ends
  async #settle(): Promise<void> {
    const runs = await this.db.priceCollectionRun.findMany({
      where: { finishedAt: null },
      select: { id: true, stoppedAt: true, items: { select: { orderId: true, errorCode: true, unansweredOrders: true, order: ITEM_ORDER } } },
    });
    for (const { id: runId, stoppedAt, items } of runs) {
      for (const { orderId, unansweredOrders, order } of items) {
        if (orderId === null || !order || !isNotTaken(order)) continue;
        // By the order and not the page, whose next one another copy of the app may have made by now
        await this.db.priceCollectionItem.updateMany({ where: { orderId }, data: returnedPage(unansweredOrders, order.errorCode) });
      }
      const states = items.map(itemState);
      if (states.includes("collecting") || (stoppedAt === null && states.includes("waiting"))) continue;
      const { count } = await this.db.priceCollectionRun.updateMany({ where: { id: runId, finishedAt: null }, data: { finishedAt: new Date(this.now()) } });
      if (count) this.log.info({ runId }, "price comparisons: a collection ended");
    }
  }
}
