import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { OrderNotFound } from "../orders/errors.js";
import { ConfirmationConflict, ConfirmationNotFound } from "./errors.js";
import type { ConfirmationDraft, ConfirmationsService, OrderConfirmations } from "./store.js";

const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const headers = { cookie: "session=t1" };
const STATE: OrderConfirmations = { approved: null, confirmations: [], isOutdated: false };
const DRAFT = { orderId: 12 } as ConfirmationDraft;
const HEAD = { id: 5, number: "AB/1000", issuedOn: "2027-01-02", offerNumber: "AN-1000", gross: "1.00", isReplaced: false };
const VERSION = "2027-01-02T10:00:00.000Z";
const BODY = { deliveryTime: " 10  Arbeitstage ", deliveryAddress: null, comment: "", version: VERSION };
const TERMS = { deliveryTime: "10 Arbeitstage", deliveryAddress: null, comment: null };

// Order 12 and its confirmation 5; records each change with its arguments
function fakeService(failure?: Error) {
  const calls: unknown[][] = [];
  const record = <T>(name: string, value: T) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return failure ? Promise.reject(failure) : Promise.resolve(value);
  };
  const service: ConfirmationsService = {
    choices: record("choices", { isPerson: false, products: [] }), approve: record("approve", STATE), withdraw: record("withdraw", STATE),
    confirmations: (id) => (id === 12 ? Promise.resolve(STATE) : Promise.reject(new OrderNotFound("no such order"))),
    draft: record("draft", DRAFT), preview: record("preview", Buffer.from("%PDF-draft")), issue: record("issue", HEAD),
    file: (id) => Promise.resolve(id === 5 ? { number: HEAD.number, pdf: Buffer.from("%PDF-1.3") } : null),
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function start(failure?: Error) {
  const { service, calls } = fakeService(failure);
  const built = buildApp({ auth, confirmations: service });
  app = built;
  const send = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    built.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  return { built, calls, send };
}

describe("the confirmations API", () => {
  it("answers nobody without a session", async () => {
    const { built, calls } = start();
    for (const [method, url] of [
      ["GET", "/api/offers/1/quantities"], ["PUT", "/api/orders/12/approval"], ["DELETE", "/api/orders/12/approval"], ["GET", "/api/orders/12/confirmations"],
      ["GET", "/api/orders/12/confirmation"], ["POST", "/api/orders/12/confirmation/preview"], ["POST", "/api/orders/12/confirmations"],
      ["GET", "/api/confirmations/5/pdf"],
    ] as const) {
      expect((await built.inject({ method, url, ...(method === "PUT" || method === "POST" ? { payload: {} } : {}) })).statusCode).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("gives a PDF under its number, never cached", async () => {
    const { send } = start();
    const pdf = await send("GET", "/api/confirmations/5/pdf");
    expect(pdf.headers).toMatchObject({
      "content-type": "application/pdf", "content-disposition": 'inline; filename="AB-1000.pdf"', "cache-control": "no-store", "x-content-type-options": "nosniff",
    });
    expect((await send("GET", "/api/confirmations/6/pdf")).statusCode).toBe(404);
    expect((await send("GET", "/api/orders/13/confirmations")).statusCode).toBe(404);
  });

  it("approves an offer with its quantities, and takes that back", async () => {
    const { calls, send } = start();
    expect((await send("PUT", "/api/orders/12/approval", { offerId: 1, quantities: [250, 100] })).json()).toEqual(STATE);
    expect((await send("DELETE", "/api/orders/12/approval")).statusCode).toBe(200);
    expect(calls).toEqual([["approve", 12, { offerId: 1, quantities: [250, 100] }], ["withdraw", 12]]);
  });

  it("refuses an approval it cannot take", async () => {
    const { calls, send } = start();
    for (const body of [
      {}, { offerId: 1 }, { offerId: 1, quantities: [] }, { offerId: 1, quantities: [0] }, { offerId: 1, quantities: [1.5] }, { offerId: 0, quantities: [1] },
      { offerId: 1, quantities: Array.from({ length: 51 }, () => 1) }, { offerId: 1, quantities: [1], price: "1" },
    ]) expect((await send("PUT", "/api/orders/12/approval", body)).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it("previews and gives a confirmation of the version and the delivery asked for", async () => {
    const { calls, send } = start();
    const preview = await send("POST", "/api/orders/12/confirmation/preview", BODY);
    expect([preview.statusCode, preview.headers["content-type"], preview.body]).toEqual([200, "application/pdf", "%PDF-draft"]);
    const given = await send("POST", "/api/orders/12/confirmations", BODY);
    expect([given.statusCode, given.json()]).toEqual([201, { confirmation: HEAD }]);
    expect(calls).toEqual([["preview", 12, TERMS, VERSION, 1], ["issue", 12, TERMS, VERSION, 1]]);
  });

  it("refuses a delivery it cannot take", async () => {
    const { calls, send } = start();
    for (const body of [
      { ...BODY, version: undefined }, { ...BODY, version: "now" }, { ...BODY, deliveryTime: "x".repeat(201) }, { ...BODY, deliveryAddress: "a\n".repeat(9) },
      { ...BODY, comment: "a\u0000b" }, { ...BODY, price: "1" },
    ]) expect((await send("POST", "/api/orders/12/confirmations", body)).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it("draws only so many PDFs a minute for one user", async () => {
    const { calls, send } = start();
    for (let count = 0; count < 20; count += 1) await send("POST", "/api/orders/12/confirmation/preview", BODY);
    expect((await send("POST", "/api/orders/12/confirmations", BODY)).statusCode).toBe(429);
    expect(calls).toHaveLength(20);
  });

  it("says why there is no confirmation", async () => {
    const { send } = start(new ConfirmationConflict("changed", "read the approval again"));
    const refused = await send("POST", "/api/orders/12/confirmations", BODY);
    expect([refused.statusCode, refused.json()]).toEqual([409, { error: "changed: read the approval again" }]);
    await app?.close();
    const missing = start(new ConfirmationNotFound("no such offer"));
    expect((await missing.send("GET", "/api/offers/9/quantities")).statusCode).toBe(404);
  });
});
