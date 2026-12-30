// The queue with the real orders (src/competitors/price-orders.ts) over tables in memory and a collection service that
// answers as told. What only Postgres does, the lock of two copies and the unique indexes, is not of these tests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CollectionsClient, collectionOf, CollectionRefused, CollectionUnavailable, type PriceOrderRequest, snapshotOf,
} from "../competitors/collections-api.js";
import { collectionAnswer, doneAnswer, snapshotAnswer } from "../competitors/price-fixture.js";
import { PriceOrders } from "../competitors/price-orders.js";
import type { CompetitorCode } from "../competitors/supplier-codes.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { MAX_ORDERS_A_SITE, nextPage, PriceCollections } from "./collection.js";
import { ComparisonNotFound, NothingToCollect } from "./errors.js";
import type { ComparisonTable } from "./table.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const tables = vi.hoisted(() => ({ read: vi.fn<() => Promise<unknown>>() }));
vi.mock("./table.js", () => ({ readTable: tables.read }));

const START_MS = Date.parse("2026-12-30T10:00:00Z");
const TICK_MS = 30_000;
const MINUTE_MS = 60_000;
const COMPARISON = 5;

type Row = Record<string, unknown>;

// As Prisma's where, of what the queue and the orders ask
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, asked]) => {
    if (key === "OR") return (asked as Row[]).some((each) => matches(row, each));
    const value = row[key] ?? null;
    if (asked === undefined) return true;
    if (asked === null || typeof asked !== "object") return value === asked;
    const time = (each: unknown) => (each instanceof Date ? each.getTime() : NaN);
    const { in: listed, not, gt, lt, lte } = asked as Record<string, unknown>;
    if (Array.isArray(listed)) return listed.includes(value);
    if (not !== undefined) return value !== not;
    if (gt !== undefined) return time(value) > time(gt);
    if (lt !== undefined) return time(value) < time(lt);
    if (lte !== undefined) return time(value) <= time(lte);
    return value !== null && matches(value as Row, asked as Row);
  });
}

// models: the site of each product; a site's id is its place
function fakeDb(clock: { ms: number }, models: ReadonlyMap<number, CompetitorCode>) {
  const orders: Row[] = [];
  const runs: Row[] = [];
  const items: Row[] = [];
  const codes = [...new Set(models.values())];
  const modelOf = (id: unknown) => {
    const code = models.get(id as number) ?? "competitor-a";
    return { code: String(id), externalId: null, name: { de: `Becher ${String(id)}` }, sourceId: codes.indexOf(code), source: { code } };
  };
  const orderView = (order: Row) => ({ ...order, model: modelOf(order.modelId) });
  const runView = (run: Row) => ({ ...run, items: items.filter((item) => item.runId === run.id).map(itemView) });
  function itemView(item: Row): Row {
    const order = orders.find((each) => each.id === item.orderId);
    return { ...item, order: order ? { ...order } : null, run: runs.find((run) => run.id === item.runId), model: modelOf(item.modelId) };
  }
  const tableOf = (rows: Row[], view: (row: Row) => Row) => {
    const find = ({ where, orderBy }: { where?: Row; orderBy?: Record<string, string> | Record<string, string>[] } = {}) => {
      const found = rows.map((row) => ({ row, seen: view(row) })).filter(({ seen }) => matches(seen, where));
      const keys = [orderBy ?? []].flat().flatMap((each) => Object.entries(each));
      return found.sort((left, right) => keys.reduce((order, [key, way]) =>
        order || (Number(left.seen[key]) - Number(right.seen[key])) * (way === "desc" ? -1 : 1), 0));
    };
    return {
      find,
      findFirst: (args: object) => Promise.resolve(find(args)[0]?.seen ?? null),
      findMany: (args: object) => Promise.resolve(find(args).map(({ seen }) => seen)),
      updateMany: ({ where, data }: { where: Row; data: Row }) => {
        const found = find({ where });
        for (const { row } of found) Object.assign(row, data);
        return Promise.resolve({ count: found.length });
      },
      update: ({ where, data }: { where: Row; data: Row }) => {
        for (const { row } of find({ where })) Object.assign(row, data);
        return Promise.resolve({});
      },
    };
  };
  const taken = () => Promise.reject(new Prisma.PrismaClientKnownRequestError("taken", { code: "P2002", clientVersion: "7" }));
  const db = {
    competitorPriceOrder: tableOf(orders, orderView),
    priceCollectionRun: {
      ...tableOf(runs, runView),
      create: ({ data }: { data: { comparisonId: number; quantities: number[]; items: { createMany: { data: Row[] } } } }) => {
        if (runs.some((run) => run.comparisonId === data.comparisonId && run.stoppedAt === null && run.finishedAt === null)) return taken();
        const { items: { createMany }, ...own } = data;
        const run = { stoppedAt: null, finishedAt: null, ...own, id: runs.length + 1, createdAt: new Date(clock.ms) };
        runs.push(run);
        for (const item of createMany.data) items.push({ orderId: null, errorCode: null, unansweredOrders: 0, ...item, runId: run.id, id: items.length + 1 });
        return Promise.resolve({ id: run.id });
      },
    },
    priceCollectionItem: tableOf(items, itemView),
    competitorPriceSnapshot: { upsert: () => Promise.resolve({ id: 1 }) },
    // All of it or nothing, as Postgres
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
      const before = [orders, runs, items].map((rows) => ({ rows, kept: rows.map((row) => ({ ...row })) }));
      try {
        return await work(tx);
      } catch (error) {
        for (const { rows, kept } of before) rows.splice(0, rows.length, ...kept);
        throw error;
      }
    }),
  };
  // The queue makes its orders in a transaction alone, where the lock is
  const tx = {
    ...db,
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    competitorPriceOrder: {
      ...db.competitorPriceOrder,
      create: ({ data }: { data: Row }) => {
        if (orders.some((order) => order.modelId === data.modelId && order.finishedAt === null)) return taken();
        const order = { serviceOrderId: null, snapshotId: null, errorCode: null, finishedAt: null, ...data, id: orders.length + 1, createdAt: new Date(clock.ms) };
        orders.push(order);
        return Promise.resolve({ ...order });
      },
    },
  };
  return { db: db as unknown as PrismaClient, tables: db, tx, orders, items, taken };
}

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const missing = { kind: "not-collected" } as const;

function tableWith(models: ReadonlyMap<number, CompetitorCode>): ComparisonTable {
  const offers = [...models].map(([modelId, code]) => ({ modelId, source: { code, name: code }, prices: [missing] }));
  return { id: COMPARISON, quantities: [100, 250], rows: [{ modelId: 1, item: { modelId: 1, isActive: true }, offers }] } as unknown as ComparisonTable;
}

const site = (code: CompetitorCode, ...ids: number[]) => ids.map((id) => [id, code] as const);

function setUp(models: ReadonlyMap<number, CompetitorCode>, sources: Partial<Record<CompetitorCode, string>> = { "competitor-a": "source-a", "competitor-c": "source-c" }) {
  const clock = { ms: START_MS };
  const memory = fakeDb(clock, models);
  tables.read.mockImplementation(() => Promise.resolve(tableWith(models)));
  // The service: an order goes on until finish names its product
  const asked = new Map<string, PriceOrderRequest & { id: number }>();
  const ends = new Map<string, object>();
  const answer = (order: PriceOrderRequest & { id: number }) => {
    const end = ends.get(order.externalId);
    return collectionOf({ ...(end ? doneAnswer({ snapshot_id: order.id, ...end }) : collectionAnswer()), id: order.id });
  };
  const client = {
    onDemandSources: vi.fn(() => Promise.resolve(new Set(Object.values(sources)))),
    order: vi.fn((order: PriceOrderRequest) => {
      const kept = asked.get(order.idempotencyKey) ?? { ...order, id: asked.size + 1 };
      asked.set(order.idempotencyKey, kept);
      return Promise.resolve(answer(kept));
    }),
    collection: vi.fn((id: number) => {
      const order = [...asked.values()].find((each) => each.id === id);
      return order ? Promise.resolve(answer(order)) : Promise.reject(new CollectionRefused("collection_not_found", "none"));
    }),
    snapshot: vi.fn((id: number) => {
      const order = [...asked.values()].find((each) => each.id === id);
      return Promise.resolve(snapshotOf(snapshotAnswer({ id, source: order?.source, external_id: order?.externalId })));
    }),
  };
  const wake = vi.fn();
  // Anew: the app after a restart, with nothing but the database
  const startApp = () => {
    const orders = new PriceOrders(memory.db, { client: client as unknown as CollectionsClient, sources: () => Promise.resolve(sources) }, log, () => clock.ms);
    const collections = new PriceCollections(memory.db, orders, log, wake, () => clock.ms);
    const tick = async (times = 1) => {
      for (let count = 0; count < times; count += 1) {
        clock.ms += TICK_MS;
        await orders.advanceAll();
        await collections.step();
      }
    };
    return { orders, collections, tick };
  };
  const finish = (...ids: number[]) => ids.forEach((id) => ends.set(String(id), {}));
  const fail = (id: number, code: string) => ends.set(String(id), { state: "failed", snapshot_id: null, error: { code, message: "text" } });
  const askedFor = () => client.order.mock.calls.map(([order]) => Number(order.externalId));
  return { ...memory, clock, client, wake, startApp, finish, fail, askedFor };
}

beforeEach(() => vi.clearAllMocks());

describe("the start of a collection", () => {
  it("queues every page that lacks a price and wakes the timer, and a second press shows the same run", async () => {
    const { startApp, wake, items } = setUp(new Map([...site("competitor-a", 21, 22), ...site("competitor-c", 31)]));
    const { collections } = startApp();
    const run = await collections.start(COMPARISON);
    expect(run).toMatchObject({
      quantities: [100, 250], stoppedAt: null, finishedAt: null, pause: null,
      sites: [
        { code: "competitor-a", pages: 2, done: 0, collecting: 0, waiting: 2, failures: [] },
        { code: "competitor-c", pages: 1, done: 0, collecting: 0, waiting: 1, failures: [] },
      ],
    });
    expect(wake).toHaveBeenCalledOnce();
    const both = await Promise.all([collections.start(COMPARISON), collections.start(COMPARISON)]);
    expect(both.map((each) => each?.id)).toEqual([run?.id, run?.id]);
    expect(items).toHaveLength(3);
    expect(wake).toHaveBeenCalledOnce();
  });

  it("makes one run of two presses at once", async () => {
    const { startApp, items } = setUp(new Map(site("competitor-a", 21)));
    const { collections } = startApp();
    const [left, right] = await Promise.all([collections.start(COMPARISON), collections.start(COMPARISON)]);
    expect(left?.id).toBe(right?.id);
    expect(items).toHaveLength(1);
  });

  it("refuses with no comparison, nothing to collect, or no site that is collected", async () => {
    const { startApp } = setUp(new Map(site("competitor-f", 21)));
    const { collections } = startApp();
    await expect(collections.start(COMPARISON)).rejects.toThrow(NothingToCollect);
    tables.read.mockResolvedValue({ ...tableWith(new Map()) });
    await expect(collections.start(COMPARISON)).rejects.toThrow(NothingToCollect);
    tables.read.mockResolvedValue(null);
    await expect(collections.start(COMPARISON)).rejects.toThrow(ComparisonNotFound);
    await expect(collections.read(COMPARISON)).resolves.toBeNull();
  });
});

describe("the queue", () => {
  it("holds a few orders of each site at a time, of the comparison's quantities and every printing, to the end", async () => {
    const { startApp, client, askedFor, finish } = setUp(new Map([...site("competitor-a", 21, 22, 23, 24, 25, 26, 27), ...site("competitor-c", 31)]));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    await tick();
    expect(askedFor()).toEqual([21, 22, 23, 24, 25, 31]);
    expect(client.order).toHaveBeenCalledWith(expect.objectContaining({ quantities: [100, 250], isSiteQuantities: false, printOptions: [], maxAgeSeconds: 21_600 }));
    await tick();
    expect(client.order).toHaveBeenCalledTimes(6);
    finish(22, 31);
    await tick();
    expect(askedFor()).toEqual([21, 22, 23, 24, 25, 31, 26]);
    expect((await collections.read(COMPARISON))?.sites).toMatchObject([{ done: 1, collecting: 5, waiting: 1 }, { done: 1, collecting: 0, waiting: 0 }]);
    finish(21, 23, 24, 25, 26, 27);
    await tick(2);
    // 27 was ordered by the first of them and came at once
    expect(await collections.read(COMPARISON)).toMatchObject({ sites: [{ done: 7 }, { done: 1 }] });
    expect((await collections.read(COMPARISON))?.finishedAt).not.toBeNull();
    expect(client.order).toHaveBeenCalledTimes(8);
  });

  it("shows how far the pages being read are and about when the rest ends", async () => {
    const { startApp, client, clock } = setUp(new Map([...site("competitor-a", 21, 22, 23, 24, 25, 26), ...site("competitor-c", 31)]));
    const { collections, tick } = startApp();
    const start = await collections.start(COMPARISON);
    expect(start).toMatchObject({ leftSeconds: null, sites: [{ now: null, hold: null }, { now: null, hold: null }] });
    // The fixture's page: 48 prices of 120, not final; its end is moved to a minute after the clock
    const ending = (progress: object) => () => Promise.resolve(collectionOf(collectionAnswer({
      estimated_finish_at: new Date(clock.ms + MINUTE_MS).toISOString(), ...progress,
    })));
    client.order.mockImplementation(ending({}));
    await tick();
    const run = await collections.read(COMPARISON);
    expect(run?.sites).toMatchObject([
      { collecting: 5, waiting: 1, now: { done: 240, expected: 600, isExpectedFinal: false, pagesDone: 2 }, hold: null },
      { collecting: 1, waiting: 0, now: { done: 48, expected: 120, pagesDone: 0.4 } },
    ]);
    // The sixth page of the slower site takes a place in a minute, for as long
    expect(run?.leftSeconds).toBe(120);
    client.collection.mockImplementation(ending({ state: "queued", waiting: { reason: "cooldown", resume_after: null } }));
    await tick();
    expect((await collections.read(COMPARISON))?.sites).toMatchObject([{ now: null, hold: { reason: "cooldown" } }, { hold: { reason: "cooldown" } }]);
    client.collection.mockRejectedValue(new CollectionUnavailable("fetch failed"));
    await tick();
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: "silent", leftSeconds: null });
    // The app after a restart knows nothing of the pages until its timer's first run
    expect((await startApp().collections.read(COMPARISON))?.sites).toMatchObject([{ collecting: 5, now: null, hold: null }, { collecting: 1, now: null }]);
  });

  it("does not call a site busy before its pages had their turn", async () => {
    const { startApp, orders } = setUp(new Map([...site("competitor-a", 21, 22)]));
    const { collections } = startApp();
    // A card's order of the same site, and then of the very products
    orders.push({ id: 90, modelId: 99, finishedAt: null, serviceOrderId: 9, errorCode: null, createdAt: new Date(START_MS) });
    expect((await collections.start(COMPARISON))?.sites).toMatchObject([{ waiting: 2, hold: null }]);
    for (const modelId of [21, 22]) orders.push({ id: modelId, modelId, finishedAt: null, serviceOrderId: modelId, errorCode: null, createdAt: new Date(START_MS) });
    expect((await collections.read(COMPARISON))?.sites).toMatchObject([{ waiting: 2, hold: { reason: "site_taken" } }]);
  });

  it("names a page that failed with its reason and goes on with the rest", async () => {
    const { startApp, finish, fail } = setUp(new Map(site("competitor-a", 21, 22)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    fail(21, "product_gone");
    finish(22);
    await tick(2);
    expect(await collections.read(COMPARISON)).toMatchObject({
      pause: null, sites: [{ done: 1, waiting: 0, failures: [{ modelId: 21, name: "Becher 21", reason: "product_gone" }] }],
    });
  });

  it("waits while the service has no room, asks with one order after a pause and loses no page", async () => {
    const { startApp, client, askedFor, finish, orders } = setUp(new Map(site("competitor-a", 21, 22)));
    const { collections, tick } = startApp();
    client.order.mockRejectedValueOnce(new CollectionRefused("too_many_active_targets", "429")).mockRejectedValueOnce(new CollectionRefused("too_many_active_targets", "429"));
    await collections.start(COMPARISON);
    await tick();
    expect(askedFor()).toEqual([21]);
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: "busy", finishedAt: null, sites: [{ waiting: 2, collecting: 0, failures: [] }] });
    await tick(3);
    expect(client.order).toHaveBeenCalledTimes(1);
    await tick();
    expect(askedFor()).toEqual([21, 21]);
    await tick(4);
    expect(askedFor()).toEqual([21, 21, 21, 22]);
    expect((await collections.read(COMPARISON))?.pause).toBeNull();
    finish(21, 22);
    await tick();
    expect(await collections.read(COMPARISON)).toMatchObject({ sites: [{ done: 2, failures: [] }] });
    expect(orders.filter((order) => order.errorCode !== null)).toHaveLength(2);
  });

  it("waits for a service that refuses the key rather than spend the queue on it", async () => {
    const { startApp, client } = setUp(new Map(site("competitor-a", 21, 22)));
    const { collections, tick } = startApp();
    client.order.mockRejectedValue(new CollectionRefused("unauthorized", "401"));
    await collections.start(COMPARISON);
    await tick(2);
    expect(client.order).toHaveBeenCalledOnce();
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: "refused", sites: [{ waiting: 2, failures: [] }] });
  });

  it("makes no more orders while the service is silent, and returns a page it never took to the queue", async () => {
    const { startApp, client, orders, askedFor } = setUp(new Map(site("competitor-a", 21, 22)));
    const { collections, tick } = startApp();
    const answering = client.order.getMockImplementation();
    client.order.mockRejectedValue(new CollectionUnavailable("fetch failed"));
    await collections.start(COMPARISON);
    await tick();
    // It has only just been asked
    expect((await collections.read(COMPARISON))?.pause).toBeNull();
    await tick(2);
    expect(orders).toHaveLength(1);
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: "silent", sites: [{ collecting: 1, waiting: 1 }] });
    // Past the ten minutes an order is offered for
    await tick(20);
    expect(orders[0]).toMatchObject({ errorCode: "timed_out" });
    // The page behind it is asked for next, not the same one again
    expect(orders.map((order) => order.modelId)).toEqual([21, 22]);
    if (answering) client.order.mockImplementation(answering);
    await tick(2);
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: null, finishedAt: null, sites: [{ collecting: 2, waiting: 0, failures: [] }] });
    expect(new Set(askedFor())).toEqual(new Set([21, 22]));
  });

  it("ends a page the service never manages to answer for, and collects the others meanwhile", async () => {
    const { startApp, client, orders, finish } = setUp(new Map([...site("competitor-a", 21, 22), ...site("competitor-c", 31)]));
    const { collections, tick } = startApp();
    const answering = client.order.getMockImplementation();
    client.order.mockImplementation((order) =>
      (order.externalId === "21" || !answering ? Promise.reject(new CollectionUnavailable("HTTP 500")) : answering(order)));
    finish(22, 31);
    await collections.start(COMPARISON);
    await tick(24);
    expect(await collections.read(COMPARISON)).toMatchObject({ sites: [{ done: 1, failures: [] }, { done: 1 }] });
    await tick(45);
    expect(orders.filter((order) => order.modelId === 21)).toHaveLength(3);
    const ended = await collections.read(COMPARISON);
    expect(ended).toMatchObject({ stoppedAt: null, sites: [{ done: 1, waiting: 0, failures: [{ modelId: 21, reason: "timed_out" }] }, { done: 1 }] });
    expect(ended?.finishedAt).not.toBeNull();
  });

  it("does not ask again for a page the service took and then gave up on", async () => {
    const { startApp, client, fail } = setUp(new Map(site("competitor-a", 21)));
    const { collections, tick } = startApp();
    fail(21, "timed_out");
    await collections.start(COMPARISON);
    await tick(3);
    expect(client.order).toHaveBeenCalledOnce();
    expect(await collections.read(COMPARISON)).toMatchObject({ sites: [{ waiting: 0, failures: [{ reason: "timed_out" }] }] });
  });

  it("says that the service is silent or refuses the key when all its pages are ordered", async () => {
    const { startApp, client } = setUp(new Map(site("competitor-a", 21)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    await tick(2);
    expect(await collections.read(COMPARISON)).toMatchObject({ pause: null, sites: [{ collecting: 1 }] });
    client.collection.mockRejectedValueOnce(new CollectionUnavailable("fetch failed"));
    await tick();
    expect((await collections.read(COMPARISON))?.pause).toBe("silent");
    client.collection.mockRejectedValueOnce(new CollectionRefused("unauthorized", "401"));
    await tick();
    expect((await collections.read(COMPARISON))?.pause).toBe("refused");
    await tick();
    expect((await collections.read(COMPARISON))?.pause).toBeNull();
  });

  it("keeps no order without its page when the two cannot be written together", async () => {
    const { startApp, client, tables: db, orders, tx } = setUp(new Map(site("competitor-a", 21)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    vi.spyOn(tx.priceCollectionItem, "update").mockRejectedValueOnce(new Error("database is gone"));
    await expect(tick()).rejects.toThrow("database is gone");
    expect(orders).toHaveLength(0);
    expect(client.order).not.toHaveBeenCalled();
    await tick();
    expect(orders).toHaveLength(1);
    expect(db.$transaction).toHaveBeenCalled();
  });

  it("goes on to the next page when the product was ordered from its card at the same moment", async () => {
    const { startApp, tx, taken, askedFor } = setUp(new Map(site("competitor-a", 21, 22)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    vi.spyOn(tx.competitorPriceOrder, "create").mockImplementationOnce(taken);
    await tick();
    expect(askedFor()).toEqual([21, 22]);
  });

  it("goes on after a restart in the middle, with no page asked for twice", async () => {
    const { startApp, client, askedFor, finish } = setUp(new Map(site("competitor-a", 21, 22, 23, 24, 25, 26)));
    const before = startApp();
    await before.collections.start(COMPARISON);
    // The app went down after the order was kept and before the service heard of it
    client.order.mockRejectedValueOnce(new CollectionUnavailable("the app is closing"));
    await before.tick();
    expect(askedFor()).toEqual([21]);
    const after = startApp();
    await after.tick();
    expect(askedFor()).toEqual([21, 21, 22, 23, 24, 25]);
    const [cut, again] = client.order.mock.calls.map(([order]) => order.idempotencyKey);
    expect(again).toBe(cut);
    finish(21, 22, 23, 24, 25, 26);
    await after.tick(2);
    expect(askedFor()).toEqual([21, 21, 22, 23, 24, 25, 26]);
    expect((await after.collections.read(COMPARISON))?.sites).toMatchObject([{ done: 6 }]);
  });

  it("orders nothing more once stopped, and still brings what the service has", async () => {
    const { startApp, client, finish } = setUp(new Map(site("competitor-a", 21, 22, 23, 24, 25, 26, 27)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    await tick();
    const stopped = await collections.stop(COMPARISON);
    expect(stopped).toMatchObject({ finishedAt: null, pause: null, sites: [{ collecting: 5, waiting: 2, hold: null }] });
    expect(stopped?.stoppedAt).not.toBeNull();
    finish(21, 22, 23, 24, 25);
    await tick(2);
    expect(client.order).toHaveBeenCalledTimes(5);
    const ended = await collections.read(COMPARISON);
    expect(ended).toMatchObject({ sites: [{ done: 5, collecting: 0, waiting: 2 }] });
    expect(ended?.finishedAt).not.toBeNull();
  });

  it("can be started again while the orders of a stopped run go on, whose products wait for them to end", async () => {
    const { startApp, askedFor, finish } = setUp(new Map(site("competitor-a", 21, 22, 23, 24, 25, 26)));
    const { collections, tick } = startApp();
    const first = await collections.start(COMPARISON);
    await tick();
    await collections.stop(COMPARISON);
    const second = await collections.start(COMPARISON);
    expect(second?.id).not.toBe(first?.id);
    await tick(2);
    expect(askedFor()).toEqual([21, 22, 23, 24, 25]);
    // The first run has the whole site
    expect(await collections.read(COMPARISON)).toMatchObject({ leftSeconds: null, sites: [{ collecting: 0, waiting: 6, now: null, hold: { reason: "site_taken" } }] });
    finish(21);
    await tick();
    // The service answers the page of both runs with what it has just collected, and the room goes to the next
    expect(askedFor()).toEqual([21, 22, 23, 24, 25, 21, 26]);
    expect((await collections.read(COMPARISON))?.sites).toMatchObject([{ hold: null }]);
  });

  it("ends a stopped run at once when nothing of it was ordered", async () => {
    const { startApp } = setUp(new Map(site("competitor-a", 21)));
    const { collections } = startApp();
    await collections.start(COMPARISON);
    expect((await collections.stop(COMPARISON))?.finishedAt).not.toBeNull();
    // Nothing to stop any more
    await expect(collections.stop(COMPARISON)).resolves.toMatchObject({ sites: [{ waiting: 1 }] });
  });

  it("ends the pages of a site whose prices are collected no more, with that reason", async () => {
    const sources: Partial<Record<CompetitorCode, string>> = { "competitor-a": "source-a", "competitor-c": "source-c" };
    const { startApp, finish } = setUp(new Map([...site("competitor-a", 21), ...site("competitor-c", 31, 32)]), sources);
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    delete sources["competitor-c"];
    finish(21);
    await tick(2);
    expect(await collections.read(COMPARISON)).toMatchObject({
      sites: [{ done: 1 }, { waiting: 0, failures: [{ reason: "source_disabled" }, { reason: "source_disabled" }] }],
    });
    expect((await collections.read(COMPARISON))?.finishedAt).not.toBeNull();
  });

  it("stops by itself after two days", async () => {
    const { startApp, clock, client } = setUp(new Map(site("competitor-a", 21)));
    const { collections, tick } = startApp();
    await collections.start(COMPARISON);
    clock.ms += 48 * 60 * MINUTE_MS;
    await tick();
    expect(client.order).not.toHaveBeenCalled();
    // The page left says why, as nobody pressed «Зупинити»
    const ended = await collections.read(COMPARISON);
    expect(ended).toMatchObject({ sites: [{ waiting: 0, failures: [{ reason: "timed_out" }] }] });
    expect(ended?.stoppedAt).not.toBeNull();
    expect(log.warn).toHaveBeenCalledWith({ runs: 1 }, expect.any(String));
  });

  it("reads nothing else while no run is open", async () => {
    const { startApp, tables: db } = setUp(new Map());
    const findMany = vi.spyOn(db.priceCollectionRun, "findMany");
    await startApp().tick();
    expect(findMany).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("nextPage", () => {
  const page = (id: number, modelId: number, sourceId: number) => ({ id, modelId, sourceId, quantities: [250] });

  it("counts the orders of the products' cards too, and passes over a product being collected", () => {
    const full = new Map(Array.from({ length: MAX_ORDERS_A_SITE }, (_order, index) => [90 + index, 1]));
    expect(nextPage([page(1, 21, 1), page(2, 31, 2)], full)?.modelId).toBe(31);
    expect(nextPage([page(1, 21, 1), page(2, 22, 1)], new Map([[21, 1]]))?.modelId).toBe(22);
    expect(nextPage([page(1, 21, 1)], full)).toBeUndefined();
  });
});
