import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { ClientNotFound } from "./errors.js";
import { type ClientChange, clientFieldsOf, type ClientsQuery } from "./request.js";
import type { ClientEntry, ClientsService } from "./store.js";

const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const headers = { cookie: "session=t1" };

function fakeService() {
  const calls = { pages: [] as ClientsQuery[], created: [] as ClientChange[], changed: [] as [number, ClientChange][] };
  const entryOf = (id: number, { fields, isArchived = false }: ClientChange): ClientEntry =>
    ({ ...clientFieldsOf(null, { kind: "person", lastName: "Muster", ...fields }), id, number: "1000", isArchived });
  const service: ClientsService = {
    page: (query) => {
      calls.pages.push(query);
      return Promise.resolve({ total: 0, page: query.page, pageSize: 50, items: [] });
    },
    create: async (change) => {
      clientFieldsOf(null, change.fields);
      calls.created.push(change);
      return Promise.resolve(entryOf(5, change));
    },
    change: (id, change) => {
      if (id !== 5) return Promise.reject(new ClientNotFound("no such client"));
      calls.changed.push([id, change]);
      return Promise.resolve(entryOf(id, change));
    },
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("/api/clients", () => {
  it("answers nobody without a session", async () => {
    app = buildApp({ auth, clients: fakeService().service });
    expect((await app.inject({ method: "POST", url: "/api/clients/page", payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/clients", payload: { kind: "person" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "PATCH", url: "/api/clients/5", payload: { city: "Berlin" } })).statusCode).toBe(401);
  });

  it("gives a manager a page, uncached", async () => {
    const { service, calls } = fakeService();
    app = buildApp({ auth, clients: service });
    const response = await app.inject({ method: "POST", url: "/api/clients/page", headers, payload: { text: "Muster", page: 2 } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(calls.pages).toEqual([{ words: ["muster"], isArchivedShown: false, page: 2 }]);
  });

  it("makes a client, and refuses one with no name, a field it does not know or a number of the sender's own", async () => {
    const { service, calls } = fakeService();
    app = buildApp({ auth, clients: service });
    const post = (payload: object) => app?.inject({ method: "POST", url: "/api/clients", headers, payload });
    expect((await post({ kind: "person", lastName: " Muster " }))?.statusCode).toBe(201);
    expect(calls.created).toEqual([{ fields: { kind: "person", lastName: "Muster" } }]);
    for (const wrong of [
      { kind: "organisation" }, { lastName: "Muster" }, { kind: "other", lastName: "Muster" }, { kind: "person", lastName: "M\u0000" },
      { kind: "person", lastName: "Muster", email: "nobody" }, { kind: "person", lastName: "Muster", number: "7" },
    ]) {
      expect([wrong, (await post(wrong))?.statusCode]).toEqual([wrong, 400]);
    }
    expect(calls.created).toHaveLength(1);
  });

  it("changes a client, 404 for one it does not have, 400 for nothing to change", async () => {
    const { service, calls } = fakeService();
    app = buildApp({ auth, clients: service });
    const patch = (id: number, payload: object) => app?.inject({ method: "PATCH", url: `/api/clients/${id}`, headers, payload });
    expect((await patch(5, { isArchived: true }))?.json()).toMatchObject({ id: 5, isArchived: true });
    expect(calls.changed).toEqual([[5, { fields: {}, isArchived: true }]]);
    expect((await patch(6, { city: "Berlin" }))?.statusCode).toBe(404);
    expect((await patch(5, {}))?.statusCode).toBe(400);
    expect((await patch(5, { isArchived: null }))?.statusCode).toBe(400);
  });
});
