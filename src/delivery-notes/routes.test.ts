import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { SESSION as headers, SIGNED_IN as auth } from "../documents/auth-fixture.js";
import { DocumentConflict } from "../documents/errors.js";
import type { DeliveryNoteDraft, DeliveryNotesService, OrderDeliveryNotes } from "./store.js";

const STATE: OrderDeliveryNotes = { deliveryNotes: [], isOutdated: false, isReady: true };
const HEAD = { id: 5, number: "LI-1000", issuedOn: "2027-01-02", confirmationNumber: "AB-1000", isReplaced: false };
const VERSION = "2027-01-02T10:00:00.000Z";
const BODY = { deliveryAddress: " Lager 5 \n54321 Hafen", version: VERSION };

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
  const service: DeliveryNotesService = {
    given: record("given", STATE), draft: record("draft", { orderId: 12 } as DeliveryNoteDraft), preview: record("preview", Buffer.from("%PDF-draft")),
    issue: record("issue", HEAD), file: (id) => Promise.resolve(id === 5 ? { number: HEAD.number, pdf: Buffer.from("%PDF-1.3") } : null),
  };
  const built = buildApp({ auth, deliveryNotes: service });
  app = built;
  const send = async (method: "GET" | "POST", url: string, payload?: object) => built.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  return { built, calls, send };
}

describe("the delivery notes API", () => {
  it("answers nobody without a session", async () => {
    const { built, calls } = start();
    for (const [method, url] of [
      ["GET", "/api/orders/12/delivery-notes"], ["GET", "/api/orders/12/delivery-note"], ["POST", "/api/orders/12/delivery-note/preview"],
      ["POST", "/api/orders/12/delivery-notes"], ["GET", "/api/delivery-notes/5/pdf"],
    ] as const) expect((await built.inject({ method, url, ...(method === "POST" ? { payload: {} } : {}) })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("previews and gives one of the version and to the address asked for", async () => {
    const { calls, send } = start();
    const preview = await send("POST", "/api/orders/12/delivery-note/preview", BODY);
    expect([preview.statusCode, preview.headers["content-disposition"]]).toEqual([200, 'inline; filename="Lieferschein-Entwurf.pdf"']);
    const given = await send("POST", "/api/orders/12/delivery-notes", BODY);
    expect([given.statusCode, given.json()]).toEqual([201, { deliveryNote: HEAD }]);
    const terms = { deliveryAddress: "Lager 5\n54321 Hafen" };
    expect(calls).toEqual([["preview", 12, terms, VERSION, 1], ["issue", 12, terms, VERSION, 1]]);
    expect((await send("GET", "/api/orders/12/delivery-notes")).json()).toEqual(STATE);
  });

  it("gives a PDF under its number, never cached", async () => {
    const { send } = start();
    expect((await send("GET", "/api/delivery-notes/5/pdf")).headers).toMatchObject({
      "content-type": "application/pdf", "content-disposition": 'inline; filename="LI-1000.pdf"', "cache-control": "no-store",
    });
    expect((await send("GET", "/api/delivery-notes/6/pdf")).statusCode).toBe(404);
  });

  it("refuses an address it cannot take, and a price", async () => {
    const { calls, send } = start();
    for (const body of [{ ...BODY, version: undefined }, { ...BODY, deliveryAddress: "a\n".repeat(9) }, { ...BODY, deliveryAddress: "a\u0000" }, { ...BODY, price: "1" }]) {
      expect((await send("POST", "/api/orders/12/delivery-notes", body)).statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("says why there is none", async () => {
    const { send } = start(new DocumentConflict("not-confirmed", "give a confirmation first"));
    const refused = await send("GET", "/api/orders/12/delivery-note");
    expect([refused.statusCode, refused.json()]).toEqual([409, { error: "not-confirmed: give a confirmation first" }]);
  });
});
