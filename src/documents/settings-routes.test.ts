import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import type { SessionUser } from "../auth/store.js";
import { DocumentSettingsError } from "./errors.js";
import type { DocumentSettingsAnswer, DocumentSettingsChange, DocumentSettingsService } from "./settings.js";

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
const URL_PATH = "/api/admin/document-settings";
const as = (token: string) => ({ cookie: `session=${token}` });
const ANSWER = { settings: { vatPercent: 19 }, numbering: { offer: { prefix: "AN-", nextNumber: 1000 } } } as unknown as DocumentSettingsAnswer;

function fakeService(overrides: Partial<DocumentSettingsService> = {}) {
  const saved: [DocumentSettingsChange, number][] = [];
  const service: DocumentSettingsService = {
    read: () => Promise.resolve(ANSWER),
    save: (...args) => {
      saved.push(args);
      return Promise.resolve(ANSWER);
    },
    ...overrides,
  };
  return { service, saved };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const patch = (payload: object, token = "admin") => app?.inject({ method: "PATCH", url: URL_PATH, headers: as(token), payload });

describe(URL_PATH, () => {
  it("is the admin's alone, to read and to save", async () => {
    const { service, saved } = fakeService();
    app = buildApp({ auth, documentSettings: service });
    expect((await app.inject({ method: "GET", url: URL_PATH, headers: as("manager") })).statusCode).toBe(403);
    expect((await patch({ settings: { name: "Muster" } }, "manager"))?.statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: URL_PATH, headers: as("admin") })).json()).toEqual(ANSWER);
    expect(saved).toEqual([]);
  });

  it("saves only what is changed, with who saved it", async () => {
    const { service, saved } = fakeService();
    app = buildApp({ auth, documentSettings: service });
    expect((await patch({ settings: { paymentDays: 14 }, numbering: { invoice: { nextNumber: 1017 } } }))?.statusCode).toBe(200);
    expect(saved).toEqual([[{ settings: { paymentDays: 14 }, numbering: { invoice: { nextNumber: 1017 } } }, 1]]);
  });

  it("refuses what is out of range or unknown", async () => {
    const { service, saved } = fakeService();
    app = buildApp({ auth, documentSettings: service });
    for (const wrong of [
      {}, { settings: { vatPercent: 101 } }, { settings: { vatPercent: null } }, { settings: { paymentDays: null } },
      { settings: { prepaymentPercent: 0 } },
      { settings: { paymentDays: 1.5 } }, { settings: { logo: "x" } }, { settings: { iban: "DE00" } },
      { numbering: { offer: { nextNumber: 0 } } }, { numbering: { offer: { prefix: "A N" } } }, { numbering: { offer: { prefix: null } } }, { numbering: { reminder: { nextNumber: 1 } } },
    ]) {
      expect([wrong, (await patch(wrong))?.statusCode]).toEqual([wrong, 400]);
    }
    expect(saved).toEqual([]);
  });

  it("says which number is given already", async () => {
    app = buildApp({ auth, documentSettings: fakeService({
      save: () => Promise.reject(new DocumentSettingsError("client: number 1009 is given already, go on from 1010 or above")),
    }).service });
    const response = await patch({ numbering: { client: { nextNumber: 5 } } });
    expect(response?.statusCode).toBe(400);
    expect(response?.json()).toEqual({ error: "client: number 1009 is given already, go on from 1010 or above" });
  });
});
