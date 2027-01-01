import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { dayAfter, today } from "../documents/days.js";
import { OrderNotFound } from "../orders/errors.js";
import { OfferConflict } from "./errors.js";
import type { OfferDraft, OffersService } from "./store.js";

const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const headers = { cookie: "session=t1" };
const DRAFT = { orderId: 12 } as OfferDraft;
const HEAD = { id: 5, number: "AN/1000", issuedOn: "2026-12-31", validUntil: "2027-01-14", gross: null };
const VERSION = "2026-12-31T11:00:00.000Z";
const TERMS = { validUntil: dayAfter(today(), 14), productionTime: null, version: VERSION };

// Order 12 and its offer 5; records each change with its arguments
function fakeService(conflict?: OfferConflict) {
  const calls: unknown[][] = [];
  const record = <T>(name: string, value: T) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return conflict ? Promise.reject(conflict) : Promise.resolve(value);
  };
  const service: OffersService = {
    draft: (id) => (id === 12 ? Promise.resolve(DRAFT) : Promise.reject(new OrderNotFound("no such order"))),
    changeTexts: record("changeTexts", DRAFT), choosePhotos: record("choosePhotos", DRAFT), addPhoto: record("addPhoto", DRAFT),
    ownPhoto: (_at, id) => Promise.resolve(id === 3 ? Buffer.from("jpeg") : null),
    preview: record("preview", Buffer.from("%PDF-draft")), issue: record("issue", HEAD), offers: () => Promise.resolve([HEAD]),
    file: (id) => Promise.resolve(id === 5 ? { number: HEAD.number, pdf: Buffer.from("%PDF-1.3") } : null),
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function start(conflict?: OfferConflict) {
  const { service, calls } = fakeService(conflict);
  const built = buildApp({ auth, offers: service });
  app = built;
  const send = async (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object) =>
    built.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  return { built, calls, send };
}

describe("the offers API", () => {
  it("answers nobody without a session: a PDF and a photo as much as the rest", async () => {
    const { built, calls } = start();
    for (const [method, url] of [
      ["GET", "/api/orders/12/offer"], ["GET", "/api/orders/12/offers"], ["POST", "/api/orders/12/offers"], ["POST", "/api/orders/12/offer/preview"],
      ["GET", "/api/offers/5/pdf"], ["GET", "/api/orders/12/offer/items/1/photos/3.jpg"], ["PATCH", "/api/orders/12/offer/items/1"],
    ] as const) {
      expect((await built.inject({ method, url, ...(method === "GET" ? {} : { payload: {} }) })).statusCode).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("gives a PDF under its number, never cached", async () => {
    const { send } = start();
    const pdf = await send("GET", "/api/offers/5/pdf");
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers).toMatchObject({
      "content-type": "application/pdf", "content-disposition": 'inline; filename="AN-1000.pdf"', "cache-control": "no-store", "x-content-type-options": "nosniff",
    });
    expect((await send("GET", "/api/offers/6/pdf")).statusCode).toBe(404);
    expect((await send("GET", "/api/orders/13/offer")).statusCode).toBe(404);
  });

  it("previews and gives an offer of the version and the terms asked for", async () => {
    const { calls, send } = start();
    const preview = await send("POST", "/api/orders/12/offer/preview", TERMS);
    expect([preview.statusCode, preview.headers["content-type"], preview.body]).toEqual([200, "application/pdf", "%PDF-draft"]);
    const given = await send("POST", "/api/orders/12/offers", TERMS);
    expect([given.statusCode, given.json()]).toEqual([201, { offer: HEAD }]);
    const terms = { issuedOn: today(), validUntil: TERMS.validUntil, productionTime: null };
    expect(calls).toEqual([["preview", 12, terms, VERSION, 1], ["issue", 12, terms, VERSION, 1]]);
  });

  it("takes no offer with a term left out or out of its range", async () => {
    const { calls, send } = start();
    for (const body of [{ ...TERMS, version: undefined }, { ...TERMS, validUntil: null }, { ...TERMS, validUntil: "2020-01-01" }, { ...TERMS, price: "1" }]) {
      expect((await send("POST", "/api/orders/12/offers", body)).statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("draws only so many PDFs a minute for one user, previews and offers together", async () => {
    const { calls, send } = start();
    for (let count = 0; count < 19; count += 1) await send("POST", "/api/orders/12/offer/preview", TERMS);
    expect((await send("POST", "/api/orders/12/offers", TERMS)).statusCode).toBe(201);
    const refused = await send("POST", "/api/orders/12/offers", TERMS);
    expect([refused.statusCode, Number(refused.headers["retry-after"]) > 0]).toEqual([429, true]);
    expect(calls).toHaveLength(20);
  });

  it("says why there is no offer", async () => {
    const { send } = start(new OfferConflict("missing", "no-price"));
    const answer = await send("POST", "/api/orders/12/offers", TERMS);
    expect([answer.statusCode, answer.json()]).toEqual([409, { error: "missing: no-price" }]);
  });

  it("changes a text and the photos of a product", async () => {
    const { calls, send } = start();
    const at = { orderId: 12, itemId: 1 };
    expect((await send("PATCH", "/api/orders/12/offer/items/1", { features: null, printNote: " 1-farbig " })).statusCode).toBe(200);
    expect((await send("PUT", "/api/orders/12/offer/items/1/photos", { photos: [{ photoId: 7 }, { ownId: 3 }] })).statusCode).toBe(200);
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "red" } }).png().toBuffer();
    expect((await send("POST", "/api/orders/12/offer/items/1/photos", { image: `data:image/png;base64,${png.toString("base64")}` })).statusCode).toBe(201);
    expect(calls).toEqual([
      ["changeTexts", at, { features: null, printNote: "1-farbig" }, 1], ["choosePhotos", at, [{ photoId: 7 }, { ownId: 3 }], 1],
      ["addPhoto", at, expect.any(Buffer), 1],
    ]);
  });

  it("refuses a text, a choice or a file it cannot take", async () => {
    const { calls, send } = start();
    const item = "/api/orders/12/offer/items/1";
    for (const body of [{}, { netPrice: "1" }, { link: "javascript:alert(1)" }, { title: "x".repeat(201) }]) expect((await send("PATCH", item, body)).statusCode).toBe(400);
    for (const photos of [[{ photoId: 1, ownId: 1 }], [{}], [{ photoId: 1 }, { photoId: 1 }], Array.from({ length: 7 }, (_, index) => ({ photoId: index + 1 }))]) {
      expect((await send("PUT", `${item}/photos`, { photos })).statusCode).toBe(400);
    }
    for (const image of ["https://example.test/a.jpg", "data:image/svg+xml;base64,PHN2Zy8+", `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}`]) {
      expect((await send("POST", `${item}/photos`, { image })).statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it("gives a photo the user added, a client's layout as often as not, without leaving it in the browser", async () => {
    const { send } = start();
    const photo = await send("GET", "/api/orders/12/offer/items/1/photos/3.jpg");
    expect(photo.headers).toMatchObject({ "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    expect((await send("GET", "/api/orders/12/offer/items/1/photos/4.jpg")).statusCode).toBe(404);
    expect((await send("GET", "/api/orders/12/offer/items/1/photos/..%2F3.jpg")).statusCode).toBe(400);
  });
});
