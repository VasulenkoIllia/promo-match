import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { SearchTimedOut } from "../search/errors.js";
import type { OwnProductCard, OwnProductsPage } from "./assortment.js";
import { OwnProductExists, OwnProductInputError, OwnProductNotFound } from "./errors.js";
import type { NewOwnProduct, OwnProductChange, OwnProductsQuery } from "./request.js";
import type { ModelLink, OwnProductList, OwnProductsService } from "./store.js";

const LIST: OwnProductList = {
  products: [{
    id: 1, name: "Кружка", code: "K-1", links: [{
      modelId: 7, type: "same", source: { code: "axpol", name: "Axpol" }, code: "V1", name: "Mug", category: ["DRINKWARE"],
      isActive: true, photoUrl: "https://files.axpol.com/a.jpg", photoThumbUrl: null,
    }],
  }],
  isComplete: true,
};
const LINKS: ModelLink[] = [{ modelId: 7, ownProductId: 1, ownProductName: "Кружка", type: "same" }];
const PAGE: OwnProductsPage = {
  total: 1, page: 1, pageSize: 48, items: [{
    id: 1, name: "Кружка", code: "K-1", category: null, isArchived: false, cover: null,
    links: { same: 1, analog: 0, suppliers: 1, competitors: 0 },
  }],
};
const CARD: OwnProductCard = {
  id: 1, name: "Кружка", code: "K-1", description: null, category: null, isArchived: false,
  createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", coverModelId: null, chosenCoverModelId: null,
  links: [], suggestions: [], isComplete: true,
};

// Records what it was asked; a test overrides what it needs to fail
function fakeService(overrides: Partial<OwnProductsService> = {}) {
  const calls = {
    created: [] as NewOwnProduct[], linked: [] as unknown[][], unlinked: [] as number[][], modelIds: [] as number[][],
    pages: [] as OwnProductsQuery[], cards: [] as number[], changed: [] as [number, OwnProductChange][],
  };
  const service: OwnProductsService = {
    list: () => Promise.resolve(LIST),
    create: (input) => {
      calls.created.push(input);
      return Promise.resolve({ id: 2, ...input });
    },
    linksOfModels: (modelIds) => {
      calls.modelIds.push(modelIds);
      return Promise.resolve(LINKS);
    },
    link: (...args) => {
      calls.linked.push(args);
      return Promise.resolve();
    },
    unlink: (...args) => {
      calls.unlinked.push(args);
      return Promise.resolve(true);
    },
    page: (query) => {
      calls.pages.push(query);
      return Promise.resolve(PAGE);
    },
    card: (id) => {
      calls.cards.push(id);
      return Promise.resolve(id === 1 ? CARD : null);
    },
    change: (...args) => {
      calls.changed.push(args);
      return Promise.resolve();
    },
    ...overrides,
  };
  return { service, calls };
}

let app: ReturnType<typeof buildApp> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// Only this session's cookie is signed in
const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "tester", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const SIGNED_IN = { cookie: "session=t1" };

function appWith(service: OwnProductsService) {
  app = buildApp({ auth, ownProducts: service });
  return app;
}

describe("POST /api/own-products", () => {
  const post = (service: OwnProductsService, payload: Record<string, unknown>) =>
    appWith(service).inject({ method: "POST", url: "/api/own-products", headers: SIGNED_IN, payload });

  it("creates the product with its name and code tidied", async () => {
    const { service, calls } = fakeService();
    const response = await post(service, { name: "  Кружка   біла\n", code: " K-1 " });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ id: 2, name: "Кружка біла", code: "K-1" });
    expect(calls.created).toEqual([{ name: "Кружка біла", code: "K-1" }]);
  });

  it("takes a code left blank as no code", async () => {
    const { service, calls } = fakeService();
    await post(service, { name: "Кружка", code: "  " });
    expect(calls.created).toEqual([{ name: "Кружка", code: null }]);
  });

  it.each([
    ["no name", { code: "K-1" }],
    ["a blank name", { name: " \n " }],
    ["a name over the bound", { name: "к".repeat(201) }],
    ["a code over the bound", { name: "Кружка", code: "к".repeat(61) }],
    ["a NUL in the name, which Postgres text cannot hold", { name: "Кру\u0000жка" }],
    ["a NUL in the code", { name: "Кружка", code: "K\u00001" }],
    ["a field the API does not take", { name: "Кружка", price: 5 }],
  ])("answers 400 to %s, without creating anything", async (_title, payload) => {
    const { service, calls } = fakeService();
    const response = await post(service, payload);
    expect(response.statusCode).toBe(400);
    expect(calls.created).toEqual([]);
  });

  it("answers 409 when the name or code is taken", async () => {
    const { service } = fakeService({ create: () => Promise.reject(new OwnProductExists("another own product has this name or code")) });
    const response = await post(service, { name: "Кружка" });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "another own product has this name or code" });
  });

  it("answers 500 to an error it does not know, without its details", async () => {
    const { service } = fakeService({ create: () => Promise.reject(new Error("relation own_product does not exist")) });
    const response = await post(service, { name: "Кружка" });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("own_product");
  });

  it.each([
    ["text/plain", '{"name":"Кружка"}'],
    ["application/x-www-form-urlencoded", "name=x"],
  ])("takes nothing a cross-site form can send: %s", async (contentType, payload) => {
    const { service, calls } = fakeService();
    const response = await appWith(service).inject({
      method: "POST", url: "/api/own-products", headers: { ...SIGNED_IN, "content-type": contentType }, payload,
    });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(calls.created).toEqual([]);
  });
});

describe("GET /api/own-products", () => {
  it("lists the products with their linked models", async () => {
    const response = await appWith(fakeService().service).inject({ method: "GET", url: "/api/own-products", headers: SIGNED_IN });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(LIST);
  });
});

describe("GET /api/own-products/links", () => {
  const get = (service: OwnProductsService, query: string) =>
    appWith(service).inject({ method: "GET", url: `/api/own-products/links?${query}`, headers: SIGNED_IN });

  it("reads the links of the models asked for, one or several", async () => {
    const { service, calls } = fakeService();
    const several = await get(service, "modelIds=7&modelIds=9");
    expect(several.statusCode).toBe(200);
    expect(several.json()).toEqual({ links: LINKS });
    await app?.close();
    await get(service, "modelIds=7");
    expect(calls.modelIds).toEqual([[7, 9], [7]]);
  });

  it.each([
    ["no models", ""],
    ["a model that is not a number", "modelIds=abc"],
    ["a model id past the column", "modelIds=2147483648"],
    ["more models than a search shows", Array.from({ length: 101 }, (_item, index) => `modelIds=${index + 1}`).join("&")],
  ])("answers 400 to %s", async (_title, query) => {
    const { service, calls } = fakeService();
    const response = await get(service, query);
    expect(response.statusCode).toBe(400);
    expect(calls.modelIds).toEqual([]);
  });
});

describe("PUT /api/own-products/:ownProductId/links/:modelId", () => {
  const put = (service: OwnProductsService, path: string, payload: Record<string, unknown>) =>
    appWith(service).inject({ method: "PUT", url: `/api/own-products/${path}`, headers: SIGNED_IN, payload });

  it("links the model with the type", async () => {
    const { service, calls } = fakeService();
    const response = await put(service, "1/links/7", { type: "analog" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ownProductId: 1, modelId: 7, type: "analog" });
    expect(calls.linked).toEqual([[1, 7, "analog"]]);
  });

  it.each([
    ["an unknown type", "1/links/7", { type: "similar" }],
    ["no type", "1/links/7", {}],
    ["a field the API does not take", "1/links/7", { type: "same", note: "x" }],
    ["an own product that is not a number", "abc/links/7", { type: "same" }],
    ["a model id of 0", "1/links/0", { type: "same" }],
    ["a model id past the column", "1/links/2147483648", { type: "same" }],
  ])("answers 400 to %s, without linking", async (_title, path, payload) => {
    const { service, calls } = fakeService();
    const response = await put(service, path, payload);
    expect(response.statusCode).toBe(400);
    expect(calls.linked).toEqual([]);
  });

  it("answers 404 when the own product or the model is not there", async () => {
    const { service } = fakeService({ link: () => Promise.reject(new OwnProductNotFound("no such own product or model")) });
    const response = await put(service, "1/links/7", { type: "same" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "no such own product or model" });
  });
});

describe("DELETE /api/own-products/:ownProductId/links/:modelId", () => {
  it("unlinks the pair and says whether it was linked, so a repeat is safe", async () => {
    const { service, calls } = fakeService();
    const first = await appWith(service).inject({ method: "DELETE", url: "/api/own-products/1/links/7", headers: SIGNED_IN });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ isRemoved: true });
    expect(calls.unlinked).toEqual([[1, 7]]);
    await app?.close();
    const repeat = await appWith(fakeService({ unlink: () => Promise.resolve(false) }).service)
      .inject({ method: "DELETE", url: "/api/own-products/1/links/7", headers: SIGNED_IN });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toEqual({ isRemoved: false });
  });
});

describe("GET /api/own-products/page", () => {
  const get = (service: OwnProductsService, query: string) =>
    appWith(service).inject({ method: "GET", url: `/api/own-products/page${query}`, headers: SIGNED_IN });

  it("reads a page with the filters given, and the defaults for the rest", async () => {
    const { service, calls } = fakeService();
    const response = await get(service, "?text=%20Кружка%20БІЛА%20кружка&category=drinkware&links=with&isArchivedShown=true&order=name&page=2");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(PAGE);
    await app?.close();
    await get(service, "");
    expect(calls.pages).toEqual([
      { words: ["кружка", "біла"], category: "drinkware", links: "with", isArchivedShown: true, order: "name", page: 2 },
      { words: [], category: null, links: null, isArchivedShown: false, order: "newest", page: 1 },
    ]);
  });

  it.each([
    ["more than five words", "?text=a%20b%20c%20d%20e%20f"],
    ["an unknown links filter", "?links=some"],
    ["an unknown order", "?order=price"],
    ["page 0", "?page=0"],
    ["a page past the bound", "?page=1001"],
    ["a field the API does not take", "?scope=all"],
  ])("answers 400 to %s", async (_title, query) => {
    const response = await get(fakeService().service, query);
    expect(response.statusCode).toBe(400);
  });

  it("answers 400 to a category the shared list does not have", async () => {
    const { service } = fakeService({ page: () => Promise.reject(new OwnProductInputError("unknown shared category: x")) });
    const response = await get(service, "?category=x");
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "unknown shared category: x" });
  });
});

describe("GET /api/own-products/:ownProductId", () => {
  const get = (service: OwnProductsService, id: string) =>
    appWith(service).inject({ method: "GET", url: `/api/own-products/${id}`, headers: SIGNED_IN });

  it("reads the card, and 404 for a product not there", async () => {
    const { service, calls } = fakeService();
    const found = await get(service, "1");
    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual(CARD);
    await app?.close();
    const missing = await get(service, "2");
    expect(missing.statusCode).toBe(404);
    expect(calls.cards).toEqual([1, 2]);
  });

  it.each(["abc", "0", "2147483648"])("answers 400 to the id %s", async (id) => {
    const { service, calls } = fakeService();
    expect((await get(service, id)).statusCode).toBe(400);
    expect(calls.cards).toEqual([]);
  });

  it("answers 504 when the linked models' read takes too long", async () => {
    const { service } = fakeService({ card: () => Promise.reject(new SearchTimedOut("canceling statement")) });
    const response = await get(service, "1");
    expect(response.statusCode).toBe(504);
    expect(response.body).not.toContain("canceling");
  });
});

describe("PATCH /api/own-products/:ownProductId", () => {
  const patch = (service: OwnProductsService, id: string, payload: Record<string, unknown>) =>
    appWith(service).inject({ method: "PATCH", url: `/api/own-products/${id}`, headers: SIGNED_IN, payload });

  it("changes what is given, tidied, and answers the card after it", async () => {
    const { service, calls } = fakeService();
    const response = await patch(service, "1", {
      name: " Кружка  біла ", code: " ", description: "  Перший рядок  \r\n\r\n\r\n  другий ", category: "drinkware.mugs",
      coverModelId: 7, isArchived: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(CARD);
    expect(calls.changed).toEqual([[1, {
      name: "Кружка біла", code: null, description: "Перший рядок\n\nдругий", category: "drinkware.mugs", coverModelId: 7,
      isArchived: true,
    }]]);
  });

  it("clears the category, the cover and the description", async () => {
    const { service, calls } = fakeService();
    await patch(service, "1", { category: null, coverModelId: null, description: " \n " });
    expect(calls.changed).toEqual([[1, { category: null, coverModelId: null, description: null }]]);
  });

  it.each([
    ["nothing to change", {}],
    ["a blank name", { name: "  " }],
    ["a name over the bound", { name: "к".repeat(201) }],
    ["a description over the bound", { description: "к".repeat(2001) }],
    ["a NUL in the description", { description: "a\u0000b" }],
    ["a cover id of 0", { coverModelId: 0 }],
    ["an archive mark that is not a boolean", { isArchived: "yes" }],
    ["a field the API does not take", { price: 5 }],
  ])("answers 400 to %s, without changing anything", async (_title, payload) => {
    const { service, calls } = fakeService();
    const response = await patch(service, "1", payload);
    expect(response.statusCode).toBe(400);
    expect(calls.changed).toEqual([]);
  });

  it.each([
    [new OwnProductInputError("the cover is not a model linked to the product"), 400],
    [new OwnProductNotFound("no such own product"), 404],
    [new OwnProductExists("another own product has this name or code"), 409],
  ])("answers %s with %i", async (error, status) => {
    const { service } = fakeService({ change: () => Promise.reject(error) });
    const response = await patch(service, "1", { name: "Кружка" });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: error.message });
  });
});

describe("the login", () => {
  const requests = [
    { method: "GET", url: "/api/own-products" },
    { method: "POST", url: "/api/own-products", payload: { name: "Кружка" } },
    { method: "GET", url: "/api/own-products/links?modelIds=7" },
    { method: "PUT", url: "/api/own-products/1/links/7", payload: { type: "same" } },
    { method: "DELETE", url: "/api/own-products/1/links/7" },
    { method: "GET", url: "/api/own-products/page" },
    { method: "GET", url: "/api/own-products/1" },
    { method: "PATCH", url: "/api/own-products/1", payload: { isArchived: true } },
  ] as const;
  const NO_CALLS = { created: [], linked: [], unlinked: [], modelIds: [], pages: [], cards: [], changed: [] };

  it.each(requests)("answers 401 to $method $url without a session", async (request) => {
    const { service, calls } = fakeService();
    const response = await appWith(service).inject(request);
    expect(response.statusCode).toBe(401);
    expect(calls).toEqual(NO_CALLS);
  });

  it.each(requests)("refuses $method $url from another site, even with the cookie", async (request) => {
    const { service, calls } = fakeService();
    const response = await appWith(service).inject({ ...request, headers: { ...SIGNED_IN, "sec-fetch-site": "same-site" } });
    expect(response.statusCode).toBe(403);
    expect(calls).toEqual(NO_CALLS);
  });

  it.each(requests)("takes $method $url from a signed-in page", async (request) => {
    const response = await appWith(fakeService().service)
      .inject({ ...request, headers: { ...SIGNED_IN, "sec-fetch-site": "same-origin" } });
    expect(response.statusCode).toBeLessThan(300);
  });

  it("has no routes without the service", async () => {
    app = buildApp({ auth });
    const response = await app.inject({ method: "GET", url: "/api/own-products", headers: SIGNED_IN });
    expect(response.statusCode).toBe(404);
  });
});
