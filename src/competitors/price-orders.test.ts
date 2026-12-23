import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CompetitorPriceOrder, type CompetitorPriceSnapshot, Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { type Collection, collectionOf, CollectionRefused, type CollectionsClient, CollectionUnavailable, snapshotOf } from "./collections-api.js";
import { collectionAnswer, doneAnswer, gridAnswer, snapshotAnswer } from "./price-fixture.js";
import { PriceOrders } from "./price-orders.js";
import { PriceRequestError } from "./price-request.js";
import { ScraperError } from "./scraper-api.js";

const START_MS = Date.parse("2026-12-23T10:00:00Z");
const MINUTE_MS = 60_000;
const BODY = { quantities: [250], isSiteQuantities: false, printOptions: ["1 Farbe"] };
const PRODUCT = {
  isActive: true, printing: { colorOptions: ["Unbedruckt", "1 Farbe"] }, attributes: { quantitySteps: [{ quantity: 25 }], minQuantity: 25 },
  source: { code: "competitor-a" },
};

// The two tables in memory, with the rules the migration puts on them: one open order a product, one snapshot a moment
function fakeDb(clock: { ms: number }, product: object | null = PRODUCT) {
  const orders: CompetitorPriceOrder[] = [];
  const snapshots: CompetitorPriceSnapshot[] = [];
  const withModel = (order: CompetitorPriceOrder) => ({ ...order, model: { code: "1000001" } });
  const tables = {
    productModel: { findUnique: () => Promise.resolve(product) },
    competitorPriceOrder: {
      create: ({ data }: { data: Partial<CompetitorPriceOrder> }) => {
        if (orders.some((order) => order.finishedAt === null)) {
          return Promise.reject(new Prisma.PrismaClientKnownRequestError("taken", { code: "P2002", clientVersion: "7" }));
        }
        const order = {
          serviceOrderId: null, snapshotId: null, errorCode: null, finishedAt: null, ...data, id: orders.length + 1, createdAt: new Date(clock.ms),
        } as CompetitorPriceOrder;
        orders.push(order);
        return Promise.resolve({ ...order });
      },
      findFirst: ({ where }: { where: { finishedAt?: unknown; snapshotId?: unknown } }) => {
        const newest = [...orders].reverse();
        if (where.finishedAt === null) return Promise.resolve(newest.filter((order) => order.finishedAt === null).map(withModel)[0] ?? null);
        if (where.snapshotId === undefined) return Promise.resolve(newest.find((order) => order.finishedAt !== null) ?? null);
        const order = newest.find((each) => each.snapshotId !== null);
        return Promise.resolve(order ? { ...order, snapshot: snapshots.find((each) => each.id === order.snapshotId) } : null);
      },
      findMany: () => Promise.resolve(orders.filter((order) => order.finishedAt === null).map(withModel)),
      updateMany: ({ where, data }: { where: { id: number; finishedAt?: null; serviceOrderId?: number | null }; data: object }) => {
        const found = orders.filter((order) => order.id === where.id && (where.finishedAt === undefined || order.finishedAt === null)
          && (where.serviceOrderId === undefined || order.serviceOrderId === where.serviceOrderId));
        for (const order of found) Object.assign(order, data);
        return Promise.resolve({ count: found.length });
      },
    },
    competitorPriceSnapshot: {
      upsert: ({ create }: { create: Partial<CompetitorPriceSnapshot> }) => {
        const kept = snapshots.find((each) => each.collectedAt.getTime() === create.collectedAt?.getTime());
        if (kept) return Promise.resolve(kept);
        const snapshot = { ...create, id: snapshots.length + 1 } as CompetitorPriceSnapshot;
        snapshots.push(snapshot);
        return Promise.resolve(snapshot);
      },
    },
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(tables),
  };
  return { db: tables as unknown as PrismaClient, orders, snapshots };
}

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
beforeEach(() => vi.clearAllMocks());

function setUp({ product, hasClient = true }: { product?: object | null; hasClient?: boolean } = {}) {
  const clock = { ms: START_MS };
  const tables = fakeDb(clock, product);
  const client = {
    isOnDemand: vi.fn(() => Promise.resolve(true)),
    order: vi.fn<CollectionsClient["order"]>(() => Promise.resolve(collectionOf(collectionAnswer()))),
    collection: vi.fn<CollectionsClient["collection"]>(() => Promise.resolve(collectionOf(collectionAnswer()))),
    snapshot: vi.fn<CollectionsClient["snapshot"]>(() => Promise.resolve(snapshotOf(snapshotAnswer()))),
  };
  const service = new PriceOrders(tables.db, hasClient ? client as unknown as CollectionsClient : undefined, log, () => clock.ms);
  // Past the seconds the tabs share a read of the service for
  const later = (ms = 5_000) => { clock.ms += ms; };
  return { ...tables, client, service, later };
}

const done = (target: object = {}): Collection => collectionOf(doneAnswer({ ...target }));

describe("an order of prices", () => {
  it("is kept, sent, followed and its prices copied here with their date", async () => {
    const { service, client, orders, snapshots, later } = setUp();
    const placed = await service.order(7, BODY);
    expect(placed?.order).toMatchObject({ phase: "collecting", done: 48, expected: 120, asked: BODY });
    expect(client.order).toHaveBeenCalledWith(expect.objectContaining({ externalId: "1000001", maxAgeSeconds: 21_600, ...BODY }));
    client.collection.mockResolvedValue(done());
    later();
    const read = await service.read(7);
    expect(client.collection).toHaveBeenCalledWith(41);
    expect(read).toMatchObject({
      order: null, failure: null,
      prices: { collectedAt: "2026-12-23T10:02:00.000Z", isComplete: true, isReused: false, currency: "EUR" },
    });
    expect(read?.prices?.table.quantities).toEqual([25, 250]);
    expect(orders[0]).toMatchObject({ snapshotId: 1, serviceOrderId: 41, errorCode: null });
    // The whole grid as it came, for a later use
    expect(snapshots[0]?.grid).toEqual(gridAnswer());
  });

  it("is sent again with the same key after a cut connection, and no second one is made", async () => {
    const { service, client, orders, later } = setUp();
    client.order.mockRejectedValueOnce(new CollectionUnavailable("fetch failed"));
    expect((await service.order(7, BODY))?.order?.phase).toBe("sending");
    later();
    expect((await service.read(7))?.order?.phase).toBe("collecting");
    expect(orders).toHaveLength(1);
    const keys = client.order.mock.calls.map(([order]) => order.idempotencyKey);
    expect(keys).toEqual([orders[0]?.idempotencyKey, orders[0]?.idempotencyKey]);
    expect(client.order.mock.calls[0]).toEqual(client.order.mock.calls[1]);
  });

  it("is given up when the service never took it", async () => {
    const { service, client, later } = setUp();
    client.order.mockRejectedValue(new CollectionUnavailable("fetch failed"));
    await service.order(7, BODY);
    later(11 * MINUTE_MS);
    expect(await service.read(7)).toMatchObject({ order: null, failure: { code: "timed_out" }, prices: null });
  });

  it("is not ended as never taken by a step that read it before it was", async () => {
    const { service, client, db, orders, later } = setUp();
    client.order.mockRejectedValueOnce(new CollectionUnavailable("fetch failed"));
    await service.order(7, BODY);
    const stale = await db.competitorPriceOrder.findMany();
    later();
    await service.read(7);
    expect(orders[0]?.serviceOrderId).toBe(41);
    vi.spyOn(db.competitorPriceOrder, "findMany").mockResolvedValue(stale);
    later(11 * MINUTE_MS);
    await service.advanceAll();
    expect(orders[0]?.finishedAt).toBeNull();
  });

  it("is one a product: another press shows the order still going", async () => {
    const { service, client, orders } = setUp();
    await Promise.all([service.order(7, BODY), service.order(7, { ...BODY, quantities: [500] })]);
    const read = await service.order(7, { ...BODY, quantities: [1000] });
    expect(orders).toHaveLength(1);
    expect(client.order).toHaveBeenCalledOnce();
    expect(read?.order?.asked.quantities).toEqual([250]);
  });

  it("ends with the service's reason, and the prices before it stay", async () => {
    const { service, client, later } = setUp();
    client.order.mockResolvedValueOnce(done());
    await service.order(7, BODY);
    later();
    client.order.mockRejectedValueOnce(new CollectionRefused("source_disabled", "HTTP 422"));
    const read = await service.order(7, BODY);
    expect(read).toMatchObject({ order: null, failure: { code: "source_disabled" }, prices: { collectedAt: "2026-12-23T10:02:00.000Z" } });
    later();
    client.order.mockResolvedValueOnce(done({ state: "failed", snapshot_id: null, error: { code: "product_gone", message: null } }));
    expect((await service.order(7, BODY))?.failure?.code).toBe("product_gone");
  });

  it("goes on while the service is silent or its key is refused midway", async () => {
    const { service, client, orders, later } = setUp();
    await service.order(7, BODY);
    for (const error of [new CollectionUnavailable("HTTP 503"), new CollectionRefused("unauthorized", "HTTP 401")]) {
      client.collection.mockRejectedValueOnce(error);
      later();
      expect((await service.read(7))?.order?.phase).toBe("silent");
    }
    expect(orders[0]?.finishedAt).toBeNull();
    client.collection.mockRejectedValueOnce(new CollectionRefused("collection_not_found", "HTTP 404"));
    later();
    expect((await service.read(7))?.failure?.code).toBe("collection_not_found");
  });

  it("brings its prices however late they are read, and is given up when they are not there", async () => {
    const DAYS_3_MS = 72 * 60 * MINUTE_MS;
    const late = setUp();
    await late.service.order(7, BODY);
    late.client.collection.mockResolvedValue(done());
    late.later(DAYS_3_MS);
    expect((await late.service.read(7))?.prices).not.toBeNull();
    const endings: [() => Promise<Collection>, string][] = [
      [() => Promise.resolve(collectionOf(collectionAnswer())), "timed_out"],
      [() => Promise.reject(new CollectionUnavailable("HTTP 503")), "timed_out"],
      [() => Promise.reject(new CollectionRefused("unauthorized", "HTTP 401")), "unauthorized"],
    ];
    for (const [answer, code] of endings) {
      const { service, client, later } = setUp();
      await service.order(7, BODY);
      client.collection.mockImplementation(answer);
      later(DAYS_3_MS);
      expect((await service.read(7))?.failure?.code).toBe(code);
    }
  });

  it("is one line in the log while the service is away, and one when it is back", async () => {
    const { service, client, later } = setUp();
    await service.order(7, BODY);
    client.collection.mockRejectedValue(new CollectionUnavailable("HTTP 503"));
    for (let read = 0; read < 5; read += 1) {
      later();
      await service.read(7);
    }
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      { orderId: 1, serviceOrderId: 41, error: "HTTP 503" }, "competitor prices: the service does not answer");
    client.collection.mockResolvedValue(collectionOf(collectionAnswer()));
    later();
    await service.read(7);
    expect(log.info).toHaveBeenLastCalledWith({ orderId: 1 }, "competitor prices: the service answers again");
  });

  it("leaves the service's own words on a failure in the log", async () => {
    const { service, client } = setUp();
    client.order.mockResolvedValue(done({ state: "failed", snapshot_id: null, error: { code: "run_failed", message: "no worker" } }));
    await service.order(7, BODY);
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      { orderId: 1, modelId: 7, serviceOrderId: 41, code: "run_failed", reason: "no worker" }, "competitor prices: ended without prices");
  });

  it("asks for a new collection whatever is fresh when it is renewed", async () => {
    const { service, client } = setUp();
    await service.order(7, { ...BODY, isRenewed: true });
    expect(client.order).toHaveBeenCalledWith(expect.objectContaining({ maxAgeSeconds: 0 }));
  });
});

describe("the prices shown", () => {
  it("are at once those collected before, wider than asked, kept once and said to be so", async () => {
    const { service, client, snapshots, later } = setUp();
    client.snapshot.mockResolvedValue(snapshotOf(snapshotAnswer({ collected_at: "2026-12-23T08:00:00Z" })));
    client.order.mockResolvedValue(done({ state: "fresh" }));
    const read = await service.order(7, BODY);
    expect(read).toMatchObject({ order: null, prices: { isReused: true, scope: { isSiteQuantities: true, variants: [] } } });
    expect(read?.prices?.table.rows).toHaveLength(3);
    later();
    await service.order(7, BODY);
    expect(snapshots).toHaveLength(1);
  });

  it("say when a part of the site's answers could not be read", async () => {
    const { service, client } = setUp();
    client.order.mockResolvedValue(done({ snapshot_is_complete: false }));
    client.snapshot.mockResolvedValue(snapshotOf(snapshotAnswer({ is_complete: false })));
    expect((await service.order(7, BODY))?.prices?.isComplete).toBe(false);
  });

  it("are never another product's, nor a grid that cannot be read", async () => {
    for (const answer of [snapshotAnswer({ external_id: "2" }), snapshotAnswer({ price_grid: gridAnswer({ cells: "none" }) })]) {
      const { service, client, snapshots } = setUp();
      client.order.mockResolvedValue(done());
      client.snapshot.mockResolvedValue(snapshotOf(answer));
      expect(await service.order(7, BODY)).toMatchObject({ failure: { code: "unreadable" }, prices: null });
      expect(snapshots).toHaveLength(0);
    }
    const { service, client } = setUp();
    client.order.mockResolvedValue(done());
    client.snapshot.mockRejectedValue(new ScraperError("the snapshot is not a price grid"));
    expect((await service.order(7, BODY))?.failure?.code).toBe("unreadable");
  });

  it("wait when their snapshot cannot be fetched now", async () => {
    const { service, client, orders, later } = setUp();
    client.order.mockResolvedValue(done());
    client.collection.mockResolvedValue(done());
    client.snapshot.mockRejectedValueOnce(new CollectionUnavailable("HTTP 404 page not found"));
    // The order was taken by the same read, so a key refused now would not end it either
    expect((await service.order(7, BODY))?.order?.phase).toBe("silent");
    expect(orders[0]?.finishedAt).toBeNull();
    later();
    expect((await service.read(7))?.prices).not.toBeNull();
  });
});

describe("the service", () => {
  it("shares one read of an order among the tabs that watch it", async () => {
    const { service, client, later } = setUp();
    await service.order(7, BODY);
    later();
    await Promise.all([service.read(7), service.read(7), service.read(7)]);
    expect(client.collection).toHaveBeenCalledOnce();
  });

  it("brings the prices with no page open", async () => {
    const { service, client, snapshots, later } = setUp();
    await service.order(7, BODY);
    client.collection.mockResolvedValue(done());
    later();
    await service.advanceAll();
    expect(snapshots).toHaveLength(1);
    client.collection.mockClear();
    later();
    await service.advanceAll();
    expect(client.collection).not.toHaveBeenCalled();
  });

  it("takes the other orders further when one cannot be kept", async () => {
    const { service, db } = setUp();
    const open = [1, 2].map((id) => ({
      ...BODY, id, modelId: id, idempotencyKey: String(id), maxAgeSeconds: 0, serviceOrderId: id, snapshotId: null, errorCode: null,
      createdAt: new Date(START_MS), finishedAt: null, model: { code: "1000001" },
    }));
    vi.spyOn(db.competitorPriceOrder, "findMany").mockResolvedValue(open);
    const client = { collection: vi.fn(() => Promise.resolve(done())), snapshot: vi.fn(() => Promise.resolve(snapshotOf(snapshotAnswer()))) };
    const orders = new PriceOrders(db, client as unknown as CollectionsClient, log, () => START_MS);
    vi.spyOn(db, "$transaction").mockRejectedValueOnce(new Error("database is gone"));
    await orders.advanceAll();
    expect(client.collection).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ orderId: 1, modelId: 1 }), "competitor prices: the order was not taken further");
    expect(await service.read(7)).not.toBeNull();
  });

  it("knows only the products of the competitor collected on request", async () => {
    for (const product of [null, { ...PRODUCT, source: { code: "competitor-b" } }, { ...PRODUCT, source: { code: "axpol" } }]) {
      const { service, client } = setUp({ product });
      expect(await service.read(7)).toBeNull();
      expect(await service.order(7, BODY)).toBeNull();
      expect(client.order).not.toHaveBeenCalled();
    }
  });

  it("collects nothing for an inactive product or without the service, and says so", async () => {
    for (const options of [{ product: { ...PRODUCT, isActive: false } }, { hasClient: false }]) {
      const { service, orders } = setUp(options);
      expect((await service.read(7))?.canCollect).toBe(false);
      await expect(service.order(7, BODY)).rejects.toThrow(PriceRequestError);
      expect(orders).toHaveLength(0);
    }
  });

  it("offers no collection once the service says the source gives none", async () => {
    const { service, client } = setUp();
    client.isOnDemand.mockResolvedValue(false);
    await service.read(7);
    expect((await service.read(7))?.canCollect).toBe(false);
    expect(client.isOnDemand).toHaveBeenCalledOnce();
  });
});
