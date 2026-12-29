import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { SessionUser } from "../auth/store.js";
import type { OnlineDiscount, OnlineDiscountService } from "./online-discount.js";

const SESSIONS = new Map<string, SessionUser>([
  ["admin", { id: 1, login: "boss", role: "admin" }],
  ["manager", { id: 2, login: "worker", role: "manager" }],
]);
const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(SESSIONS.get(token) ?? null),
    signOut: () => Promise.resolve(),
  },
};
const SHOP: OnlineDiscount = { code: "competitor-c", name: "Shop C", percent: 3, defaultPercent: 3, updatedAt: null, updatedBy: null };

function fakeDiscounts() {
  const saved: { code: string; percent: number; userId: number }[] = [];
  const service: OnlineDiscountService = {
    list: () => Promise.resolve([SHOP]),
    save: (code, percent, userId) => {
      if (code !== SHOP.code) return Promise.resolve(null);
      saved.push({ code, percent, userId });
      return Promise.resolve({ ...SHOP, percent });
    },
  };
  return { service, saved };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const put = (code: string, token: string, payload: object) => app?.inject({
  method: "PUT", url: `/api/admin/competitors/${code}/online-discount`, headers: { cookie: `session=${token}` }, payload,
});

describe("the online discount's API", () => {
  it("lists the discounts to every signed-in role and to nobody else", async () => {
    app = buildApp({ auth, onlineDiscounts: fakeDiscounts().service });
    for (const token of ["admin", "manager"]) {
      const response = await app.inject({ method: "GET", url: "/api/competitors/online-discounts", headers: { cookie: `session=${token}` } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ competitors: [SHOP] });
    }
    expect((await app.inject({ method: "GET", url: "/api/competitors/online-discounts" })).statusCode).toBe(401);
  });

  it("saves the admin's percent, 0 among them, and refuses a manager", async () => {
    const discounts = fakeDiscounts();
    app = buildApp({ auth, onlineDiscounts: discounts.service });
    expect((await put("competitor-c", "admin", { percent: 0 }))?.json()).toMatchObject({ code: "competitor-c", percent: 0 });
    expect((await put("competitor-c", "manager", { percent: 5 }))?.statusCode).toBe(403);
    expect(discounts.saved).toEqual([{ code: "competitor-c", percent: 0, userId: 1 }]);
  });

  it("refuses a percent out of range or not whole, and a competitor that gives none", async () => {
    const discounts = fakeDiscounts();
    app = buildApp({ auth, onlineDiscounts: discounts.service });
    for (const percent of [-1, 100, 2.5, null]) expect((await put("competitor-c", "admin", { percent }))?.statusCode).toBe(400);
    expect((await put("competitor-c", "admin", {}))?.statusCode).toBe(400);
    expect((await put("competitor-a", "admin", { percent: 3 }))?.statusCode).toBe(404);
    expect(discounts.saved).toEqual([]);
  });
});
