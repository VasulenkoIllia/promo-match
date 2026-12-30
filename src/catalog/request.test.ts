import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { MatchesFull, MatchInputError, MatchNotFound } from "../competitors/match-errors.js";
import { SearchInputError, SearchTimedOut } from "../search/errors.js";
import { type CatalogQuery, containsPattern, parseCatalogBody } from "./request.js";
import type { CatalogService } from "./store.js";

describe("parseCatalogBody", () => {
  it("takes the first page by code of the suppliers' active models when nothing is asked", () => {
    expect(parseCatalogBody({})).toEqual({
      scope: "suppliers", filters: {}, words: [], price: {}, offers: [], isInactiveShown: false, order: "code", page: 1,
    });
  });

  it("splits the text into words in lower case, each once", () => {
    expect(parseCatalogBody({ text: "  Black  MUG black " }).words).toEqual(["black", "mug"]);
  });

  it("refuses more than five words and a price range upside down", () => {
    expect(() => parseCatalogBody({ text: "a b c d e f" })).toThrow(SearchInputError);
    expect(() => parseCatalogBody({ price: { min: 5, max: 1 } })).toThrow("price.min is above price.max");
    expect(parseCatalogBody({ price: { min: 1, max: 1 } }).price).toEqual({ min: 1, max: 1 });
  });
});

describe("containsPattern", () => {
  // A code like V_01 or 50% is looked for as written, not as a LIKE wildcard
  it("escapes the wildcards of LIKE", () => {
    expect(containsPattern("v_01")).toBe("%v\\_01%");
    expect(containsPattern("50%")).toBe("%50\\%%");
    expect(containsPattern("a\\b")).toBe("%a\\\\b%");
  });
});

describe("POST /api/catalog", () => {
  const auth: AuthOptions = {
    isCookieSecure: false,
    service: {
      signIn: () => Promise.resolve(null),
      userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "one", role: "manager" } : null),
      signOut: () => Promise.resolve(),
    },
  };
  const queries: CatalogQuery[] = [];
  const decisions: [number, number, boolean][] = [];
  const refusals = new Map([[8, new MatchInputError("two suppliers")], [9, new MatchNotFound("off sale")], [10, new MatchesFull("20 pairs")]]);
  const service: CatalogService = {
    page: (query) => {
      queries.push(query);
      if (query.filters.sources?.includes("nobody")) return Promise.reject(new SearchInputError("unknown source: nobody"));
      if (query.filters.sources?.includes("slow")) return Promise.reject(new SearchTimedOut("past its statement_timeout"));
      return Promise.resolve({ total: 0, page: query.page, pageSize: 48, items: [] });
    },
    model: (modelId) => Promise.resolve(modelId === 4 ? ({ modelId } as never) : null),
    matches: (modelId) => Promise.resolve({ competitors: [], suppliers: modelId === 4 ? [{ modelId: 9 } as never] : [], removed: [] }),
    decide: (modelId, matchedModelId, isSame) => {
      decisions.push([modelId, matchedModelId, isSame]);
      const error = refusals.get(matchedModelId);
      return error ? Promise.reject(error) : Promise.resolve({ competitors: [], suppliers: [], removed: [] });
    },
  };
  let app: ReturnType<typeof buildApp> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const post = (payload: object, cookie = "session=t1") =>
    app?.inject({ method: "POST", url: "/api/catalog", headers: { cookie }, payload });

  it("answers a manager with a page, and refuses what it cannot read", async () => {
    app = buildApp({ auth, catalog: service });
    expect((await post({ order: "price-asc", page: 2, offers: ["sale"] }))?.json()).toEqual({ total: 0, page: 2, pageSize: 48, items: [] });
    for (const payload of [{ order: "cheapest" }, { page: 0 }, { offers: ["new"] }, { price: {} }, { filters: { minStock: 0 } }, { extra: 1 }]) {
      expect((await post(payload))?.statusCode).toBe(400);
    }
    const unknown = await post({ filters: { sources: ["nobody"] } });
    expect(unknown?.statusCode).toBe(400);
    expect(unknown?.json()).toEqual({ error: "unknown source: nobody" });
    expect((await post({}, ""))?.statusCode).toBe(401);
  });

  it("answers 504 for a page the database stopped, 429 past 60 pages a minute for one user", async () => {
    app = buildApp({ auth, catalog: service });
    expect((await post({ filters: { sources: ["slow"] } }))?.statusCode).toBe(504);
    for (let page = 2; page <= 60; page += 1) expect((await post({ page }))?.statusCode).toBe(200);
    const refused = await post({});
    expect(refused?.statusCode).toBe(429);
    expect(Number(refused?.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("gives a model's card, 404 for none", async () => {
    app = buildApp({ auth, catalog: service });
    const get = (id: string) => app?.inject({ method: "GET", url: `/api/catalog/models/${id}`, headers: { cookie: "session=t1" } });
    expect((await get("4"))?.json()).toEqual({ modelId: 4 });
    expect((await get("5"))?.statusCode).toBe(404);
    expect((await get("x"))?.statusCode).toBe(400);
  });

  it("gives a model's matches, empty lists for none, and only to a signed-in user", async () => {
    app = buildApp({ auth, catalog: service });
    const get = (id: string, cookie = "session=t1") =>
      app?.inject({ method: "GET", url: `/api/catalog/models/${id}/matches`, headers: { cookie } });
    expect((await get("4"))?.json()).toEqual({ competitors: [], suppliers: [{ modelId: 9 }], removed: [] });
    expect((await get("5"))?.json()).toEqual({ competitors: [], suppliers: [], removed: [] });
    expect((await get("0"))?.statusCode).toBe(400);
    expect((await get("4", ""))?.statusCode).toBe(401);
  });

  it("takes a word on a pair from a signed-in user, and says why it cannot", async () => {
    app = buildApp({ auth, catalog: service });
    const put = (path: string, payload: object = { isSame: true }, cookie = "session=t1") =>
      app?.inject({ method: "PUT", url: `/api/catalog/models/${path}`, headers: { cookie }, payload });
    expect((await put("4/matches/21", { isSame: false }))?.json()).toEqual({ competitors: [], suppliers: [], removed: [] });
    expect(decisions).toEqual([[4, 21, false]]);
    for (const [path, status] of [["4/matches/8", 400], ["4/matches/9", 404], ["4/matches/10", 409], ["4/matches/0", 400], ["x/matches/21", 400]] as const) {
      expect([path, (await put(path))?.statusCode]).toEqual([path, status]);
    }
    // Nothing but true and false: read as false, a null would take the pair off for everyone
    for (const payload of [{}, { isSame: null }, { isSame: 0 }, { isSame: "false" }]) {
      expect((await put("4/matches/21", payload))?.statusCode).toBe(400);
    }
    expect((await put("4/matches/21", { isSame: true }, ""))?.statusCode).toBe(401);
  });
});
