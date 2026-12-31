import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { OrderCard } from "./card.js";
import { OrderConflict, OrderNotFound } from "./errors.js";
import type { OrdersService } from "./store.js";

const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const headers = { cookie: "session=t1" };
const CARD = { id: 12 } as OrderCard;

// Order 12; records each call by name with its arguments
function fakeService() {
  const calls: unknown[][] = [];
  const record = (name: string) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return Promise.resolve(CARD);
  };
  const service: OrdersService = {
    page: (query) => {
      calls.push(["page", query]);
      return Promise.resolve({ total: 0, page: query.page, pageSize: 50, items: [] });
    },
    create: record("create"),
    order: (id) => (id === 12 ? Promise.resolve(CARD) : Promise.reject(new OrderNotFound("no such order"))),
    change: record("change"), addItem: record("addItem"), changeItem: record("changeItem"), removeItem: record("removeItem"),
    addQuantity: () => Promise.reject(new OrderConflict("the product has this quantity already")),
    changeQuantity: record("changeQuantity"), takeListPrice: record("takeListPrice"), removeQuantity: record("removeQuantity"),
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

type Method = "GET" | "POST" | "PATCH" | "DELETE";

function start() {
  const { service, calls } = fakeService();
  const built = buildApp({ auth, orders: service });
  app = built;
  const send = async (method: Method, path: string, payload?: object) =>
    built.inject({ method, url: `/api/orders${path}`, headers, ...(payload ? { payload } : {}) });
  return { built, calls, send };
}

describe("/api/orders", () => {
  it("answers nobody without a session", async () => {
    const { built, calls } = start();
    for (const [method, url] of [["POST", "/api/orders/page"], ["GET", "/api/orders/12"], ["DELETE", "/api/orders/12/items/1"]] as const) {
      expect((await built.inject({ method, url, ...(method === "POST" ? { payload: {} } : {}) })).statusCode).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("gives a manager a page and an order, uncached", async () => {
    const { calls, send } = start();
    const page = await send("POST", "/page", { text: " Muster  12 ", status: "open" });
    expect([page.statusCode, page.headers["cache-control"]]).toEqual([200, "no-store"]);
    expect(calls).toEqual([["page", { words: ["muster", "12"], status: "open", page: 1 }]]);
    expect((await send("GET", "/12")).json()).toEqual(CARD);
    expect((await send("GET", "/13")).statusCode).toBe(404);
    expect((await send("POST", "/page", { text: "a b c d e f" })).statusCode).toBe(400);
  });

  it("makes and changes an order", async () => {
    const { calls, send } = start();
    expect((await send("POST", "", { clientId: 7 })).statusCode).toBe(201);
    expect((await send("PATCH", "/12", { status: "cancelled" })).statusCode).toBe(200);
    expect(calls).toEqual([["create", 7], ["change", 12, { status: "cancelled" }]]);
    for (const wrong of [{}, { status: "sent" }, { status: null }, { clientId: null }, { vatPercent: "7" }]) {
      expect([wrong, (await send("PATCH", "/12", wrong)).statusCode]).toEqual([wrong, 400]);
    }
  });

  it("takes a product of ours, a supplier's variant or both, its quantities in order", async () => {
    const { calls, send } = start();
    expect((await send("POST", "/12/items", { modelId: 3, sku: "T1-01", quantities: [500, 100] })).statusCode).toBe(201);
    expect((await send("POST", "/12/items", { ownProductId: 2, quantities: [100] })).statusCode).toBe(201);
    expect(calls).toEqual([
      ["addItem", 12, { ownProductId: null, variant: { modelId: 3, sku: "T1-01" }, quantities: [100, 500] }],
      ["addItem", 12, { ownProductId: 2, variant: null, quantities: [100] }],
    ]);
    for (const wrong of [
      { quantities: [100] }, { modelId: 3, quantities: [100] }, { ownProductId: 2, sku: "T1-01", quantities: [100] }, { ownProductId: 2 },
      { ownProductId: 2, quantities: [] }, { ownProductId: 2, quantities: [0] }, { ownProductId: 2, quantities: [100, 100] },
      { ownProductId: 2, quantities: Array.from({ length: 11 }, (_, index) => index + 1) },
    ]) {
      expect([wrong, (await send("POST", "/12/items", wrong)).statusCode]).toEqual([wrong, 400]);
    }
  });

  it("takes one of the markup and the price, and forgets the other", async () => {
    const { calls, send } = start();
    const at = { orderId: 12, itemId: 1, quantityId: 5 };
    const url = "/12/items/1/quantities/5";
    for (const change of [{ markupPercent: "40" }, { netPrice: "2.5" }, { markupPercent: null }, { purchasePrice: null }, { otherCost: "45.00", quantity: 250 }]) {
      expect((await send("PATCH", url, change)).statusCode).toBe(200);
    }
    expect((await send("POST", `${url}/list-price`)).statusCode).toBe(200);
    expect(calls).toEqual([
      ["changeQuantity", at, { markupPercent: "40", netPrice: null }], ["changeQuantity", at, { netPrice: "2.5", markupPercent: null }],
      ["changeQuantity", at, { markupPercent: null }], ["changeQuantity", at, { purchasePrice: null }],
      ["changeQuantity", at, { otherCost: "45.00", quantity: 250 }], ["takeListPrice", at],
    ]);
  });

  it("refuses money the columns would round or not hold, and never takes an empty number for a zero", async () => {
    const { calls, send } = start();
    for (const wrong of [
      {}, { purchasePrice: "1,5" }, { purchasePrice: "-1" }, { purchasePrice: "1.23456" }, { purchasePrice: "" }, { purchasePrice: "123456789" },
      { printCost: null }, { otherCost: null }, { otherCost: "1.234" }, { netPrice: "1.234" }, { markupPercent: "1000.01" }, { markupPercent: "-5" },
      { markupPercent: "40", netPrice: "2" }, { quantity: 0 }, { quantity: null }, { quantity: 1.5 }, { quantity: 1_000_001 }, { total: "5" },
    ]) {
      expect([wrong, (await send("PATCH", "/12/items/1/quantities/5", wrong)).statusCode]).toEqual([wrong, 400]);
    }
    for (const wrong of [{}, { discountPercent: null }, { discountPercent: "100.01" }, { discountPercent: "-1" }]) {
      expect([wrong, (await send("PATCH", "/12/items/1", wrong)).statusCode]).toEqual([wrong, 400]);
    }
    expect(calls).toEqual([]);
    expect((await send("PATCH", "/12/items/1", { discountPercent: "3" })).statusCode).toBe(200);
  });

  it("answers 409 for what the order does not take as it is", async () => {
    const { send } = start();
    const response = await send("POST", "/12/items/1/quantities", { quantity: 100 });
    expect([response.statusCode, response.json()]).toEqual([409, { error: "the product has this quantity already" }]);
  });
});
