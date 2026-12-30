import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { SearchTimedOut } from "../search/errors.js";
import type { CollectionRun, PriceCollectionsService } from "./collection.js";
import { AlreadyCompared, ComparisonFull, ComparisonInputError, ComparisonNotFound, NothingToCollect } from "./errors.js";
import type { ComparisonChange, NewComparison } from "./request.js";
import type { ComparisonAnswer, ComparisonSummary, PriceComparisonsService } from "./store.js";

const DATES = { createdAt: "2026-12-29T10:00:00.000Z", updatedAt: "2026-12-29T10:00:00.000Z" };
const SUMMARY: ComparisonSummary = { id: 5, name: "Кружки", quantities: [100, 250, 500], products: 0, isArchived: false, ...DATES };
const TABLE: ComparisonAnswer = {
  id: 5, name: "Кружки", quantities: [100, 250, 500], competitors: [], printing: "none", isArchived: false, ...DATES,
  sources: [{ code: "competitor-a", name: "Shop" }], rows: [], toCollect: [{ code: "competitor-a", pages: 2, pace: "minutes", canCollect: true }],
};

function fakeService(overrides: Partial<PriceComparisonsService> = {}) {
  const calls = {
    lists: [] as boolean[], created: [] as NewComparison[], changed: [] as [number, ComparisonChange][],
    added: [] as unknown[][], removed: [] as number[][], paired: [] as unknown[][], offers: [] as unknown[][],
  };
  const service: PriceComparisonsService = {
    list: (isArchivedShown) => {
      calls.lists.push(isArchivedShown);
      return Promise.resolve({ comparisons: [SUMMARY], isComplete: true });
    },
    create: (input) => {
      calls.created.push(input);
      return Promise.resolve({ ...SUMMARY, ...input });
    },
    table: (id) => Promise.resolve(id === 5 ? TABLE : null),
    change: (...args) => {
      calls.changed.push(args);
      return Promise.resolve();
    },
    add: (...args) => {
      calls.added.push(args);
      return Promise.resolve({ isAdded: true, modelId: 7, isNew: true });
    },
    setPaired: (...args) => {
      calls.paired.push(args);
      return Promise.resolve();
    },
    setOffer: (...args) => {
      calls.offers.push(args);
      return Promise.resolve();
    },
    remove: (...args) => {
      calls.removed.push(args);
      return Promise.resolve(true);
    },
    ...overrides,
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// A manager: the comparisons are for every role
const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "tester", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const PATH = "/api/price-comparisons";

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

function send(service: PriceComparisonsService, method: Method, url: string, payload?: Record<string, unknown>, headers = { cookie: "session=t1" }) {
  app = buildApp({ auth, priceComparisons: service });
  return app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
}

describe("the price comparisons API", () => {
  it("is behind the login", async () => {
    const { service, calls } = fakeService();
    for (const [method, url] of [["GET", PATH], ["GET", `${PATH}/5`], ["PUT", `${PATH}/5/items/7`]] as const) {
      expect((await send(service, method, url, undefined, { cookie: "session=other" })).statusCode).toBe(401);
    }
    expect(calls.lists).toEqual([]);
    expect(calls.added).toEqual([]);
  });

  it("lists the comparisons, the archive only when asked", async () => {
    const { service, calls } = fakeService();
    expect((await send(service, "GET", PATH)).json()).toEqual({ comparisons: [SUMMARY], isComplete: true });
    await send(service, "GET", `${PATH}?isArchivedShown=true`);
    expect(calls.lists).toEqual([false, true]);
  });

  it("creates one with its name tidied and the usual quantities", async () => {
    const { service, calls } = fakeService();
    expect((await send(service, "POST", PATH, { name: "  Кружки   білі " })).statusCode).toBe(201);
    expect(calls.created).toEqual([{ name: "Кружки білі", quantities: [100, 250, 500] }]);
    for (const payload of [{ name: "  " }, {}, { name: "x".repeat(121) }, { name: "a\u0000b" }]) {
      expect((await send(service, "POST", PATH, payload)).statusCode).toBe(400);
    }
    expect(calls.created).toHaveLength(1);
  });

  it("gives a comparison with its rows, and 404 for none", async () => {
    const { service } = fakeService();
    expect((await send(service, "GET", `${PATH}/5`)).json()).toEqual(TABLE);
    expect((await send(service, "GET", `${PATH}/6`)).statusCode).toBe(404);
    expect((await send(service, "GET", `${PATH}/0`)).statusCode).toBe(400);
  });

  it("answers 504 when its products took too long", async () => {
    const { service } = fakeService({ table: () => Promise.reject(new SearchTimedOut("too long")) });
    expect((await send(service, "GET", `${PATH}/5`)).statusCode).toBe(504);
  });

  it("changes the fields sent, the quantities ascending", async () => {
    const { service, calls } = fakeService();
    const response = await send(service, "PATCH", `${PATH}/5`, { quantities: [500, 50], competitors: ["competitor-c"], name: " A  b" });
    expect(response.json()).toEqual(TABLE);
    await send(service, "PATCH", `${PATH}/5`, { printing: "one_color" });
    expect(calls.changed).toEqual([[5, { quantities: [50, 500], competitors: ["competitor-c"], name: "A b" }], [5, { printing: "one_color" }]]);
  });

  it("refuses a change it cannot take", async () => {
    const { service, calls } = fakeService();
    for (const payload of [
      {}, { quantities: [] }, { quantities: [1, 2, 3, 4, 5, 6] }, { quantities: [100, 100] }, { quantities: [0] }, { quantities: [1.5] },
      { competitors: ["shop"] }, { printing: "two_colors" }, { printing: null }, { name: " " }, { createdAt: "x" },
    ]) {
      expect([payload, (await send(service, "PATCH", `${PATH}/5`, payload)).statusCode]).toEqual([payload, 400]);
    }
    expect(calls.changed).toEqual([]);
  });

  it("adds and removes a product", async () => {
    const { service, calls } = fakeService();
    expect((await send(service, "PUT", `${PATH}/5/items/7`)).json()).toEqual({ isAdded: true, modelId: 7, isNew: true });
    expect((await send(service, "DELETE", `${PATH}/5/items/7`)).json()).toEqual({ isRemoved: true });
    // Alone when asked; no body, as a page opened before the choice sends it, is with its pairs
    await send(service, "PUT", `${PATH}/5/items/8`, { isPaired: false });
    await send(service, "PUT", `${PATH}/5/items/9`, {});
    await send(service, "PUT", `${PATH}/5/items/21`, { isPaired: true, supplierModelId: 3 });
    expect(calls.added).toEqual([[5, 7, true, undefined], [5, 8, false, undefined], [5, 9, true, undefined], [5, 21, true, 3]]);
    expect(calls.removed).toEqual([[5, 7]]);
  });

  it("changes one product of the comparison and answers with the table", async () => {
    const { service, calls } = fakeService();
    expect((await send(service, "PATCH", `${PATH}/5/items/7`, { isPaired: true })).json()).toEqual(TABLE);
    expect((await send(service, "PUT", `${PATH}/5/items/7/offers/21`, { isShown: false })).json()).toEqual(TABLE);
    expect(calls.paired).toEqual([[5, 7, true]]);
    expect(calls.offers).toEqual([[5, 7, 21, false]]);
  });

  it("takes nothing but true and false for them, and says why a product cannot stand there", async () => {
    const { service, calls } = fakeService();
    for (const value of [null, 0, "false", undefined]) {
      expect((await send(service, "PATCH", `${PATH}/5/items/7`, { isPaired: value })).statusCode).toBe(400);
      expect((await send(service, "PUT", `${PATH}/5/items/7/offers/21`, { isShown: value })).statusCode).toBe(400);
    }
    expect((await send(service, "PUT", `${PATH}/5/items/7`, { isPaired: null })).statusCode).toBe(400);
    expect([calls.added, calls.paired, calls.offers]).toEqual([[], [], []]);
    for (const [error, status] of [[new ComparisonInputError("no"), 400], [new ComparisonNotFound("no"), 404], [new ComparisonFull("no"), 409], [new AlreadyCompared("no"), 409]] as const) {
      const failing = fakeService({ setOffer: () => Promise.reject(error) });
      expect((await send(failing.service, "PUT", `${PATH}/5/items/7/offers/21`, { isShown: true })).statusCode).toBe(status);
    }
  });

  it("says a comparison is full, or that it or the product is not there", async () => {
    const full = fakeService({ add: () => Promise.reject(new ComparisonFull("at most 25")) });
    expect((await send(full.service, "PUT", `${PATH}/5/items/7`)).statusCode).toBe(409);
    const missing = fakeService({ add: () => Promise.reject(new ComparisonNotFound("no such product")) });
    expect((await send(missing.service, "PUT", `${PATH}/5/items/7`)).statusCode).toBe(404);
  });
});

describe("the collections of a comparison's prices", () => {
  const RUN: CollectionRun = {
    id: 3, quantities: [250], createdAt: DATES.createdAt, stoppedAt: null, finishedAt: null, pause: null, leftSeconds: 90,
    sites: [{
      code: "competitor-a", pages: 2, done: 0, collecting: 1, waiting: 1, failures: [], hold: null,
      now: { pages: 1, done: 8, expected: 24, isExpectedFinal: true, pagesDone: 1 / 3 },
    }],
  };
  const COLLECTION = `${PATH}/5/collection`;

  function call(method: Method, url: string, overrides: Partial<PriceCollectionsService> = {}, cookie = "session=t1") {
    const service: PriceCollectionsService = {
      read: (id) => Promise.resolve(id === 5 ? RUN : null), start: () => Promise.resolve(RUN),
      stop: () => Promise.resolve({ ...RUN, stoppedAt: DATES.createdAt }), step: () => Promise.resolve(true), ...overrides,
    };
    app = buildApp({ auth, priceCollections: service });
    return app.inject({ method, url, headers: { cookie } });
  }

  it("reads, starts and stops the comparison's run", async () => {
    expect((await call("GET", COLLECTION)).json()).toEqual({ run: RUN });
    expect((await call("GET", `${PATH}/6/collection`)).json()).toEqual({ run: null });
    expect((await call("POST", COLLECTION)).json()).toEqual({ run: RUN });
    expect((await call("DELETE", COLLECTION)).json()).toEqual({ run: { ...RUN, stoppedAt: DATES.createdAt } });
  });

  it("is behind the login and guarded against other sites", async () => {
    let started = 0;
    const start = () => {
      started += 1;
      return Promise.resolve(RUN);
    };
    expect((await call("POST", COLLECTION, { start }, "session=other")).statusCode).toBe(401);
    app = buildApp({ auth, priceCollections: { start } as unknown as PriceCollectionsService });
    const crossed = await app.inject({ method: "POST", url: COLLECTION, headers: { cookie: "session=t1", "sec-fetch-site": "cross-site" } });
    expect(crossed.statusCode).toBe(403);
    expect(started).toBe(0);
  });

  it("says when there is nothing to collect, or no such comparison", async () => {
    expect((await call("POST", COLLECTION, { start: () => Promise.reject(new NothingToCollect("none")) })).statusCode).toBe(409);
    expect((await call("POST", COLLECTION, { start: () => Promise.reject(new ComparisonNotFound("no such comparison")) })).statusCode).toBe(404);
    expect((await call("POST", `${PATH}/0/collection`)).statusCode).toBe(400);
  });
});
