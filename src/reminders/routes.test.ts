import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { SESSION as headers, SIGNED_IN as auth } from "../documents/auth-fixture.js";
import { DocumentConflict, DocumentNotFound } from "../documents/errors.js";
import type { OrderInvoices } from "../invoices/store.js";
import type { RemindersService } from "./store.js";

const STATE: OrderInvoices = { invoices: [], isOutdated: false, isReady: false, isPrepaymentReady: false };
const SEEN = { level: 1, left: "452.20" };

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
  const reminders: RemindersService = {
    preview: record("preview", Buffer.from("%PDF-draft")), issue: record("issue", { id: 3, number: "RE-1000-1", state: STATE }),
    file: (id) => Promise.resolve(id === 3 ? { number: "RE-1000-1", pdf: Buffer.from("%PDF-1.3") } : null),
  };
  const built = buildApp({ auth, reminders });
  app = built;
  return { built, calls, send: async (method: "GET" | "POST", url: string, payload?: object) => built.inject({ method, url, headers, ...(payload ? { payload } : {}) }) };
}

describe("the reminders API", () => {
  it("answers nobody without a session", async () => {
    const { built, calls } = start();
    for (const [method, url] of [
      ["POST", "/api/invoices/5/reminder/preview"], ["POST", "/api/invoices/5/reminders"], ["GET", "/api/reminders/3/pdf"],
    ] as const) expect((await built.inject({ method, url, ...(method === "POST" ? { payload: SEEN } : {}) })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("previews and gives the one seen, and answers with the invoices of the order", async () => {
    const { calls, send } = start();
    expect((await send("POST", "/api/invoices/5/reminder/preview", SEEN)).headers["content-disposition"]).toBe('inline; filename="Zahlungserinnerung-Entwurf.pdf"');
    const given = await send("POST", "/api/invoices/5/reminders", SEEN);
    expect([given.statusCode, given.json()]).toEqual([201, STATE]);
    expect(calls).toEqual([["preview", 5, SEEN, 1], ["issue", 5, SEEN, 1]]);
    expect((await send("GET", "/api/reminders/3/pdf")).headers["content-disposition"]).toBe('inline; filename="RE-1000-1.pdf"');
    expect((await send("GET", "/api/reminders/4/pdf")).statusCode).toBe(404);
  });

  it("refuses what is not a level and a sum", async () => {
    const { calls, send } = start();
    for (const body of [{}, { level: 0, left: "1.00" }, { level: 1.5, left: "1.00" }, { level: 1, left: "1,00" }, { level: 1 }, { ...SEEN, gross: "1" }]) {
      expect((await send("POST", "/api/invoices/5/reminders", body)).statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("says why there is none", async () => {
    const overdue = await start(new DocumentConflict("not-overdue", "no")).send("POST", "/api/invoices/5/reminders", SEEN);
    expect([overdue.statusCode, overdue.json()]).toEqual([409, { error: "not-overdue: no" }]);
    await app?.close();
    expect((await start(new DocumentNotFound("no such invoice")).send("POST", "/api/invoices/5/reminder/preview", SEEN)).statusCode).toBe(404);
  });
});
