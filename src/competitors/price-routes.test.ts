import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { PriceOrdersService, ProductPrices } from "./price-orders.js";
import { PriceRequestError } from "./price-request.js";
import { startPriceTimer } from "./price-timer.js";

const PRICES: ProductPrices = {
  canCollect: true, form: { quantitySteps: [25], minQuantity: 25, printOptions: ["1 Farbe"], pace: "minutes" }, order: null, failure: null, prices: null,
};
const BODY = { quantities: [300], isSiteQuantities: false, printOptions: ["1 Farbe"] };
const URL = "/api/catalog/models/7/prices";

function setUp(overrides: Partial<PriceOrdersService> = {}, isSignedIn = true) {
  const service = {
    read: vi.fn<PriceOrdersService["read"]>(() => Promise.resolve(PRICES)),
    order: vi.fn<PriceOrdersService["order"]>(() => Promise.resolve(PRICES)),
    advanceAll: () => Promise.resolve(),
    ...overrides,
  };
  const auth: AuthOptions = {
    isCookieSecure: false,
    service: {
      signIn: () => Promise.resolve(null),
      userOfSession: () => Promise.resolve(isSignedIn ? { id: 1, login: "tester", role: "manager" } : null),
      signOut: () => Promise.resolve(),
    },
  };
  return { service, app: buildApp({ auth, competitorPrices: service }) };
}

const SIGNED_IN = { cookie: "session=t1" };

afterEach(() => {
  vi.useRealTimers();
});

describe("/api/catalog/models/:modelId/prices", () => {
  it("answers a manager with the product's prices and takes an order", async () => {
    const { app, service } = setUp();
    const read = await app.inject({ method: "GET", url: URL, headers: SIGNED_IN });
    expect([read.statusCode, read.json()]).toEqual([200, PRICES]);
    await app.inject({ method: "GET", url: `${URL}?following=2026-12-23T10%3A00%3A00.000Z`, headers: SIGNED_IN });
    expect(service.read).toHaveBeenLastCalledWith(7, "2026-12-23T10:00:00.000Z");
    expect((await app.inject({ method: "POST", url: URL, headers: SIGNED_IN, payload: BODY })).statusCode).toBe(200);
    expect(service.order).toHaveBeenCalledWith(7, BODY);
  });

  it("is closed without a session", async () => {
    const { app, service } = setUp({}, false);
    for (const method of ["GET", "POST"] as const) {
      expect((await app.inject({ method, url: URL, headers: SIGNED_IN, payload: method === "POST" ? BODY : undefined })).statusCode).toBe(401);
    }
    expect(service.order).not.toHaveBeenCalled();
  });

  it("refuses a body the service would refuse, before any order", async () => {
    const { app, service } = setUp();
    const broken: object[] = [
      {}, { ...BODY, quantities: [0] }, { ...BODY, quantities: [1.5] }, { ...BODY, quantities: [1_000_001] }, { ...BODY, quantities: [5, 5] },
      { ...BODY, quantities: Array.from({ length: 11 }, (_each, index) => index + 1) }, { ...BODY, printOptions: ["a\u0000b"] },
      { ...BODY, printOptions: [""] }, { ...BODY, source: "elsewhere" },
    ];
    for (const payload of broken) {
      expect((await app.inject({ method: "POST", url: URL, headers: SIGNED_IN, payload })).statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(service.order).not.toHaveBeenCalled();
  });

  it("answers 404 for a product not collected on request and 400 for an order that cannot be made", async () => {
    const none = setUp({ read: () => Promise.resolve(null), order: () => Promise.resolve(null) });
    expect((await none.app.inject({ method: "GET", url: URL, headers: SIGNED_IN })).statusCode).toBe(404);
    expect((await none.app.inject({ method: "POST", url: URL, headers: SIGNED_IN, payload: BODY })).statusCode).toBe(404);
    const refused = setUp({ order: () => Promise.reject(new PriceRequestError("no quantity is chosen")) });
    const answer = await refused.app.inject({ method: "POST", url: URL, headers: SIGNED_IN, payload: BODY });
    expect([answer.statusCode, answer.json()]).toEqual([400, { error: "no quantity is chosen" }]);
  });
});

describe("startPriceTimer", () => {
  it("never doubles a run, goes on after a failed one and waits for the last on stop", async () => {
    vi.useFakeTimers();
    let finish = () => {};
    const advanceAll = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const log = { error: vi.fn() };
    const timer = startPriceTimer({ advanceAll }, log, 1_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(advanceAll).toHaveBeenCalledOnce();
    finish();
    advanceAll.mockImplementationOnce(() => Promise.reject(new Error("the database is down")));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log.error).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(advanceAll).toHaveBeenCalledTimes(3);
    let isStopped = false;
    const stopped = timer.stop().then(() => { isStopped = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(isStopped).toBe(false);
    finish();
    await stopped;
    expect(advanceAll).toHaveBeenCalledTimes(3);
  });
});
