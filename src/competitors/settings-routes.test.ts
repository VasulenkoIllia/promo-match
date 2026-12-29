import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { SessionUser } from "../auth/store.js";
import {
  type CompetitorCard, CompetitorConflictError, type CompetitorInput, CompetitorInputError, type CompetitorSettingsService,
} from "./settings-service.js";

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
const SHOP: CompetitorCard = {
  code: "competitor-c", name: "Shop C", isSetUp: true, hasSource: true, server: { serviceSource: "source-c", photoHosts: ["img.example.com"] },
  isImportOn: false, isNightlyEmbedOn: false, updatedAt: null, updatedBy: null,
};
const LIMITS = { translateUsd: 0.5, embedUsd: null };
const SEEN = { name: "Shop C", serviceSource: "source-c", isImportOn: false, isNightlyEmbedOn: false };
const INPUT: CompetitorInput = { name: "Shop C", isImportOn: true, isNightlyEmbedOn: false, seen: SEEN };

function fakeSettings() {
  const saved: { code: string; input: CompetitorInput; userId: number }[] = [];
  const service: CompetitorSettingsService = {
    limits: LIMITS,
    list: () => Promise.resolve([SHOP]),
    save: (code, input, userId) => {
      if (code !== SHOP.code) return Promise.resolve(null);
      if (input.name === "refused") return Promise.reject(new CompetitorInputError("refused"));
      if (input.name === "late") return Promise.reject(new CompetitorConflictError("changed"));
      saved.push({ code, input, userId });
      return Promise.resolve({ ...SHOP, ...input });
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
  method: "PUT", url: `/api/admin/competitors/${code}/settings`, headers: { cookie: `session=${token}` }, payload,
});

describe("the competitors' settings API", () => {
  it("lists the competitors to every signed-in role and to nobody else, the costs and the server's part to an admin only", async () => {
    app = buildApp({ auth, competitorSettings: fakeSettings().service });
    for (const [token, limits, shop] of [["admin", LIMITS, SHOP], ["manager", null, { ...SHOP, server: null }]] as const) {
      const response = await app.inject({ method: "GET", url: "/api/competitors/settings", headers: { cookie: `session=${token}` } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ competitors: [shop], limits });
    }
    expect((await app.inject({ method: "GET", url: "/api/competitors/settings" })).statusCode).toBe(401);
  });

  it("saves the admin's name and switches, and refuses a manager", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, competitorSettings: settings.service });
    expect((await put("competitor-c", "admin", INPUT))?.json()).toMatchObject({ code: "competitor-c", isImportOn: true });
    expect((await put("competitor-c", "manager", INPUT))?.statusCode).toBe(403);
    expect(settings.saved).toEqual([{ code: "competitor-c", input: INPUT, userId: 1 }]);
  });

  it("refuses a switch that is no boolean, a missing field, a name out of its form and switches changed meanwhile", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, competitorSettings: settings.service });
    for (const patch of [{ isImportOn: "true" }, { isImportOn: 1 }, { isNightlyEmbedOn: null }, { name: "" }, { name: "a".repeat(81) }, { name: "refused" },
      { seen: {} }, { seen: { ...SEEN, isImportOn: "false" } }]) {
      expect((await put("competitor-c", "admin", { ...INPUT, ...patch }))?.statusCode, JSON.stringify(patch)).toBe(400);
    }
    expect((await put("competitor-c", "admin", { name: "Shop C" }))?.statusCode).toBe(400);
    expect((await put("competitor-c", "admin", { ...INPUT, name: "late" }))?.statusCode).toBe(409);
    expect((await put("competitor-a", "admin", INPUT))?.statusCode).toBe(404);
    expect(settings.saved).toEqual([]);
  });

  it("never passes on a source or a photo host sent with them", async () => {
    const settings = fakeSettings();
    app = buildApp({ auth, competitorSettings: settings.service });
    await put("competitor-c", "admin", { ...INPUT, serviceSource: "other", photoHosts: "img.example.org" });
    expect(JSON.stringify(settings.saved)).not.toMatch(/other|example\.org/);
  });
});
