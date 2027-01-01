import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { SESSION as headers, SIGNED_IN as auth } from "../documents/auth-fixture.js";
import { dayAfter, today } from "../documents/days.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import type { PrepaymentDraft } from "./prepayment.js";
import type { InvoiceDraft, InvoiceHead, InvoicesService, OrderInvoices } from "./store.js";

const STATE: OrderInvoices = { invoices: [], isOutdated: false, isReady: true, isPrepaymentReady: false };
const HEAD = { id: 5, number: "RE-1000" } as InvoiceHead;
const VERSION = "2027-01-02T10:00:00.000Z";
const TERMS = { deliveredOn: today(), paymentDays: 14 };
const BODY = { ...TERMS, version: VERSION };
const PART = { percent: 60, deliveredOn: today(), paymentDays: 14 };
const PAYMENT = { amount: "100.50", paidOn: today(), note: null };

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function start(failure?: Error) {
  const calls: unknown[][] = [];
  const record = <T>(name: string, value: T) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return failure ? Promise.reject(failure) : Promise.resolve(value);
  };
  const service: InvoicesService = {
    given: record("given", STATE), draft: record("draft", { orderId: 12 } as InvoiceDraft), preview: record("preview", Buffer.from("%PDF-draft")),
    issue: record("issue", HEAD), file: (id) => Promise.resolve(id === 5 ? { number: HEAD.number, pdf: Buffer.from("%PDF-1.3") } : null),
    prepayment: {
      draft: record("draft part", { orderId: 12 } as PrepaymentDraft), preview: record("preview part", Buffer.from("%PDF-draft")), issue: record("issue part", HEAD),
    },
    addPayment: record("add", { paymentId: 7, state: STATE }), changePayment: record("change", STATE), removePayment: record("remove", STATE),
  };
  const built = buildApp({ auth, invoices: service });
  app = built;
  const send = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    built.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  return { built, calls, send };
}

describe("the invoices API", () => {
  it("answers nobody without a session", async () => {
    const { built, calls } = start();
    for (const [method, url] of [
      ["GET", "/api/orders/12/invoices"], ["GET", "/api/orders/12/invoice"], ["POST", "/api/orders/12/invoice/preview"], ["POST", "/api/orders/12/invoices"],
      ["GET", "/api/orders/12/prepayment-invoice"], ["POST", "/api/orders/12/prepayment-invoice/preview"], ["POST", "/api/orders/12/prepayment-invoices"],
      ["GET", "/api/invoices/5/pdf"], ["POST", "/api/invoices/5/payments"], ["PUT", "/api/invoices/5/payments/7"], ["DELETE", "/api/invoices/5/payments/7"],
    ] as const) expect((await built.inject({ method, url, ...(method === "POST" || method === "PUT" ? { payload: {} } : {}) })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("previews and gives one of the version and the terms asked for", async () => {
    const { calls, send } = start();
    expect((await send("POST", "/api/orders/12/invoice/preview", BODY)).headers["content-disposition"]).toBe('inline; filename="Rechnung-Entwurf.pdf"');
    const given = await send("POST", "/api/orders/12/invoices", { ...BODY, paymentDays: 0 });
    expect([given.statusCode, given.json()]).toEqual([201, { invoice: HEAD }]);
    expect(calls).toEqual([["preview", 12, TERMS, VERSION, 1], ["issue", 12, { ...TERMS, paymentDays: 0 }, VERSION, 1]]);
    expect((await send("GET", "/api/invoices/5/pdf")).headers["content-disposition"]).toBe('inline; filename="RE-1000.pdf"');
  });

  it("previews and gives one before the delivery, which is then among the invoices", async () => {
    const { calls, send } = start();
    expect((await send("GET", "/api/orders/12/prepayment-invoice")).json()).toEqual({ orderId: 12 });
    expect((await send("POST", "/api/orders/12/prepayment-invoice/preview", { ...PART, version: VERSION })).body).toBe("%PDF-draft");
    const given = await send("POST", "/api/orders/12/prepayment-invoices", { ...PART, percent: 100, deliveredOn: today(), version: VERSION });
    expect([given.statusCode, given.json()]).toEqual([201, { invoice: HEAD }]);
    expect(calls).toEqual([["draft part", 12, 1], ["preview part", 12, PART, VERSION, 1], ["issue part", 12, { ...PART, percent: 100, deliveredOn: today() }, VERSION, 1]]);
  });

  it("refuses a part it cannot take", async () => {
    const { calls, send } = start();
    for (const change of [
      { percent: 0 }, { percent: 101 }, { percent: 33.3 }, { percent: null }, { percent: undefined }, { paymentDays: null }, { deliveredOn: "" }, { deliveredOn: null }, { deliveredOn: undefined },
      { deliveredOn: dayAfter(today(), 400) }, { version: undefined }, { gross: "1" },
    ]) expect([change, (await send("POST", "/api/orders/12/prepayment-invoices", { ...PART, version: VERSION, ...change })).statusCode]).toEqual([change, 400]);
    expect(calls).toEqual([]);
  });

  it("refuses terms it cannot take", async () => {
    const { calls, send } = start();
    for (const body of [
      { ...BODY, version: undefined }, { ...BODY, deliveredOn: null }, { ...BODY, deliveredOn: "2027-02-30" }, { ...BODY, paymentDays: null },
      { ...BODY, paymentDays: -1 }, { ...BODY, paymentDays: 366 }, { ...BODY, paymentDays: 1.5 }, { ...BODY, gross: "1" },
    ]) expect([body, (await send("POST", "/api/orders/12/invoices", body)).statusCode]).toEqual([body, 400]);
    expect(calls).toEqual([]);
  });

  it("adds, corrects and removes a payment", async () => {
    const { calls, send } = start();
    const added = await send("POST", "/api/invoices/5/payments", { ...PAYMENT, paid: "0.00" });
    expect([added.statusCode, added.json()]).toEqual([201, STATE]);
    expect((await send("PUT", "/api/invoices/5/payments/7", { ...PAYMENT, note: " Bar ", version: VERSION })).json()).toEqual(STATE);
    expect((await send("DELETE", `/api/invoices/5/payments/7?version=${VERSION}`)).statusCode).toBe(200);
    const at = { invoiceId: 5, paymentId: 7 };
    expect(calls).toEqual([["add", 5, PAYMENT, "0.00"], ["change", at, { ...PAYMENT, note: "Bar" }, VERSION], ["remove", at, VERSION]]);
  });

  it("refuses a payment it cannot take", async () => {
    const { calls, send } = start();
    for (const change of [
      { amount: "0" }, { amount: "-5" }, { amount: "1.005" }, { amount: "1,5" }, { amount: "1e3" }, { amount: null }, { amount: "1".repeat(13) },
      { paidOn: dayAfter(today(), 2) }, { paidOn: null }, { note: "x".repeat(501) }, { paid: undefined }, { paid: "" },
    ]) expect([change, (await send("POST", "/api/invoices/5/payments", { ...PAYMENT, paid: "0.00", ...change })).statusCode]).toEqual([change, 400]);
    // Which payment was seen has to be said
    expect((await send("PUT", "/api/invoices/5/payments/7", PAYMENT)).statusCode).toBe(400);
    for (const query of ["", "?version=", "?version=yesterday"]) expect((await send("DELETE", `/api/invoices/5/payments/7${query}`)).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it("says why there is none, and that a payment is not there", async () => {
    const { send } = start(new DocumentConflict("invoiced", "the order has its invoice"));
    const refused = await send("GET", "/api/orders/12/invoice");
    expect([refused.statusCode, refused.json()]).toEqual([409, { error: "invoiced: the order has its invoice" }]);
    await app?.close();
    const gone = start(new DocumentNotFound("no such payment of the invoice"));
    expect((await gone.send("DELETE", `/api/invoices/5/payments/7?version=${VERSION}`)).statusCode).toBe(404);
  });
});
