import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { SessionUser } from "../auth/store.js";
import type { SupplierCard, SuppliersService } from "./overview.js";
import { type SettingsChange, settingsView, type SupplierSettingsService } from "./settings.js";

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
const KNOWN = new Set(["axpol", "midocean"]);

function fakeSettings() {
  const saved: { code: string; change: SettingsChange; userId: number }[] = [];
  const row = { isPaused: false, weekdays: [1, 2], importHour: 1, discountPercent: null, notes: null };
  const service: SupplierSettingsService = {
    read: (code) => Promise.resolve(KNOWN.has(code) ? settingsView(code, null) : null),
    save: (code, change, userId) => {
      if (!KNOWN.has(code)) return Promise.resolve(null);
      saved.push({ code, change, userId });
      return Promise.resolve(settingsView(code, {
        ...row, ...change, updatedAt: new Date("2026-11-29T10:00:00Z"), updatedById: userId, updatedBy: { login: "boss" },
      }));
    },
  };
  return { service, saved };
}

const card = { model: "m", settings: settingsView("axpol", null), runs: [], lastImportDiscount: 25 } as unknown as SupplierCard;
const suppliers: SuppliersService = {
  overview: () => Promise.reject(new Error("not asked")),
  card: (code) => Promise.resolve(code === "axpol" ? card : null),
};

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const as = (token: string) => ({ cookie: `session=${token}` });
const body = { isPaused: false, weekdays: [3, 1], importHour: 7, discountPercent: 30, notes: " paid by invoice " };
const put = (code: string, token: string, payload: unknown = body) =>
  app?.inject({ method: "PUT", url: `/api/admin/suppliers/${code}/settings`, headers: as(token), payload: payload as object });

describe("GET /api/suppliers/:code", () => {
  it("gives the card to every signed-in role, 404 for a code no supplier has", async () => {
    app = buildApp({ auth, suppliers });
    for (const token of ["admin", "manager"]) {
      const response = await app.inject({ method: "GET", url: "/api/suppliers/axpol", headers: as(token) });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ lastImportDiscount: 25 });
    }
    expect((await app.inject({ method: "GET", url: "/api/suppliers/nobody", headers: as("manager") })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/suppliers/Axpol!", headers: as("manager") })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/suppliers/axpol" })).statusCode).toBe(401);
  });
});

describe("PUT /api/admin/suppliers/:code/settings", () => {
  it("saves the admin's settings with the days sorted and the notes trimmed, and names who saved them", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, supplierSettings: settings.service });
    const response = await put("axpol", "admin");
    expect(response?.statusCode).toBe(200);
    expect(response?.json()).toMatchObject({
      isSetUp: true, weekdays: [1, 3], importHour: 7, discountPercent: 30, notes: "paid by invoice", updatedBy: "boss",
    });
    expect(settings.saved).toEqual([{
      code: "axpol", change: { isPaused: false, weekdays: [1, 3], importHour: 7, discountPercent: 30, notes: "paid by invoice" },
      userId: 1,
    }]);
  });

  it("hands on only the settings given, for a supplier with a discount and without", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, supplierSettings: settings.service });
    expect((await put("axpol", "admin", { notes: "paid by invoice" }))?.statusCode).toBe(200);
    expect((await put("midocean", "admin", { isPaused: true }))?.statusCode).toBe(200);
    expect(settings.saved.map((each) => each.change)).toEqual([{ notes: "paid by invoice" }, { isPaused: true }]);
  });

  it("refuses a manager, and saves nothing", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, supplierSettings: settings.service });
    expect((await put("axpol", "manager"))?.statusCode).toBe(403);
    expect(settings.saved).toEqual([]);
  });

  // The discount makes the prices of the next import: a value out of range or where none applies is refused
  it("refuses a discount out of range, a fraction, a discount the supplier does not take, no day, an hour out of the day and an unknown field", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, supplierSettings: settings.service });
    for (const payload of [
      { ...body, discountPercent: 100 }, { ...body, discountPercent: -1 }, { ...body, discountPercent: 12.5 },
      { ...body, weekdays: [] }, { ...body, weekdays: [0] }, { ...body, weekdays: [8] }, { ...body, extra: 1 },
      { ...body, notes: "x".repeat(2001) }, { ...body, importHour: 24 }, { ...body, importHour: -1 }, { ...body, importHour: 7.5 },
    ]) {
      expect((await put("axpol", "admin", payload))?.statusCode).toBe(400);
    }
    const midocean = await put("midocean", "admin");
    expect(midocean?.statusCode).toBe(400);
    expect(midocean?.json()).toEqual({ error: "midocean takes no discount" });
    expect((await put("axpol", "admin", { ...body, discountPercent: null }))?.statusCode).toBe(400);
    expect(settings.saved).toEqual([]);
  });

  it("answers 404 for a code no supplier has", async () => {
    app = buildApp({ auth, supplierSettings: fakeSettings().service });
    expect((await put("nobody", "admin", { ...body, discountPercent: null }))?.statusCode).toBe(404);
  });
});
