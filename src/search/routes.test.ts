import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import type { AuthOptions } from "../auth/routes.js";
import { type CostLedger, createCostLedger, type Spend } from "../costs/ledger.js";
import { InputRejected, ProviderError } from "../embeddings/api.js";
import { BudgetReached } from "../embeddings/batch.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ModelNotConfigured, SearchTimedOut } from "./errors.js";
import { createSearchJournal, type JournalEntry, type JournalWrite } from "./journal.js";
import type { SearchInput } from "./request.js";
import { browserAnswer, loggedFailure, loggedFilters, loggedSearch, registerSearchRoutes, searchFailure } from "./routes.js";
import { CODE_DEFAULT_SETTINGS } from "./settings.js";
import type { SearchOptions, SearchResponse, SearchService } from "./search.js";

const png = Buffer.alloc(24);
Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
png.writeUInt32BE(64, 16);
png.writeUInt32BE(48, 20);

const options: SearchOptions = {
  models: [{ name: "gemini-embedding-2/1536", provider: "gemini", isDefault: true, isConfigured: true }],
  sources: [{ code: "axpol", name: "Axpol", kind: "supplier", hasStock: true }],
  categories: [{ source: "axpol", path: ["DRINKWARE", "mugs"], models: 3 }],
  sharedCategories: [{
    code: "drinkware", name: { uk: "Посуд для напоїв", en: "Drinkware" }, models: 3, competitorModels: 0,
    categories: [{ code: "drinkware.mugs", name: { uk: "Кружки й чашки", en: "Mugs & cups" }, models: 3, competitorModels: 0 }],
  }],
  unmappedCategories: [{ source: "axpol", path: [], models: 2 }],
};

// Records what it was asked and answers with what the test sets
function fakeSearch(answer: () => Promise<SearchResponse>): SearchService & { inputs: SearchInput[] } {
  const inputs: SearchInput[] = [];
  return {
    inputs,
    search: (input) => {
      inputs.push(input);
      return answer();
    },
    options: () => Promise.resolve(options),
  };
}

const empty: SearchResponse = {
  model: "gemini-embedding-2/1536", lists: ["text-photo", "text-text"], isComplete: true, hasCloseMatch: null, queryParse: null, tookMs: 5,
  spends: [], featureChecks: [], exact: null, results: [],
};
let app: ReturnType<typeof buildApp> | undefined;

// A session token "u7" is user 7; anything else is no session
const auth: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(/^u\d+$/.test(token) ? { id: Number(token.slice(1)), login: token, role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
const SIGNED_IN = { cookie: "session=u1" };

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function post(service: SearchService, payload: unknown) {
  app = buildApp({ auth, search: service });
  return app.inject({ method: "POST", url: "/api/search", headers: SIGNED_IN, payload: payload as Record<string, unknown> });
}

describe("POST /api/search", () => {
  it("passes the text, the photo, the model and the filters to the search", async () => {
    const service = fakeSearch(() => Promise.resolve(empty));
    const response = await post(service, {
      text: "red mug", image: png.toString("base64"), model: "voyage-multimodal-3.5/1024", limit: 10, parseQuery: false,
      filters: {
        sources: ["axpol"], categories: [{ source: "axpol", path: ["DRINKWARE"] }], sharedCategories: ["drinkware", "bags.cooler"],
        minStock: 100, offers: ["promotion", "sale"],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ...browserAnswer(empty), searchId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      settings: { ...CODE_DEFAULT_SETTINGS, isParseQuery: false }, changedSettings: ["isParseQuery"],
    });
    const [input] = service.inputs;
    expect(input?.model).toBe("voyage-multimodal-3.5/1024");
    expect(input?.parseQuery).toBe(false);
    expect(input?.image?.info).toEqual({ mimeType: "image/png", width: 64, height: 48 });
    expect(input?.filters).toEqual({
      sources: ["axpol"], categories: [{ source: "axpol", path: ["DRINKWARE"] }], sharedCategories: ["drinkware", "bags.cooler"],
      minStock: 100, offers: ["promotion", "sale"],
    });
  });

  it.each([
    ["an unknown model", { text: "mug", model: "clip" }],
    ["a limit over the cap", { text: "mug", limit: 101 }],
    ["a stock below 1", { text: "mug", filters: { minStock: 0 } }],
    ["a category without a path", { text: "mug", filters: { categories: [{ source: "axpol", path: [] }] } }],
    ["an empty list of sources", { text: "mug", filters: { sources: [] } }],
    ["an empty list of shared categories", { text: "mug", filters: { sharedCategories: [] } }],
    ["a shared category code of another shape", { text: "mug", filters: { sharedCategories: ["Drinkware > mugs"] } }],
    ["a shared category three levels deep", { text: "mug", filters: { sharedCategories: ["drinkware.mugs.ceramic"] } }],
    ["a misspelt filter", { text: "mug", filters: { minstock: 5 } }],
    ["an empty list of offers", { text: "mug", filters: { offers: [] } }],
    ["an offer no supplier marks", { text: "mug", filters: { offers: ["new"] } }],
    ["a field the API does not take", { text: "mug", lists: ["text-text"] }],
    ["a parse flag that is not a boolean", { text: "mug", parseQuery: "no" }],
    ["exact conditions that are not «all»", { text: "mug", exactConditions: "some" }],
    ["an empty list of exact conditions", { text: "mug", exactConditions: [] }],
    ["an exact condition the catalogue does not hold", { text: "mug", exactConditions: ["color"] }],
    ["an exact condition twice", { text: "mug", exactConditions: ["gsm", "gsm"] }],
  ])("answers 400 to %s, before any search", async (_title, payload) => {
    const service = fakeSearch(() => Promise.resolve(empty));
    const response = await post(service, payload);
    expect(response.statusCode).toBe(400);
    expect(service.inputs).toEqual([]);
  });

  it("answers 400 with its reason to a request without a text or a photo, or with a broken photo", async () => {
    const service = fakeSearch(() => Promise.resolve(empty));
    const noInput = await post(service, { text: " " });
    expect(noInput.json()).toEqual({ error: "give a text, an image or both" });
    await app?.close();
    const broken = await post(service, { image: Buffer.from("<html>").toString("base64") });
    expect(broken.statusCode).toBe(400);
    expect(broken.json<{ error: string }>().error).toMatch(/^the image cannot be used: not a JPEG or PNG/);
    expect(service.inputs).toEqual([]);
  });

  it("answers 200 to a search whose list stopped short, with isComplete false", async () => {
    const response = await post(fakeSearch(() => Promise.resolve({ ...empty, isComplete: false })), { text: "mug" });
    expect(response.statusCode).toBe(200);
    expect(response.json<SearchResponse>().isComplete).toBe(false);
  });

  it("reads the text by default and answers 200 with the parse even when Claude was unavailable", async () => {
    const queryParse = {
      status: "unavailable", model: "claude-haiku-5-5", reason: "timed-out", message: "no answer within 10000 ms",
    } as const;
    const service = fakeSearch(() => Promise.resolve({ ...empty, queryParse }));
    const response = await post(service, { text: "червона чашка" });
    expect(response.statusCode).toBe(200);
    expect(response.json<SearchResponse>().queryParse).toEqual(queryParse);
    expect(service.inputs[0]?.parseQuery).toBe(true);
  });

  it.each([
    [new BudgetReached("budget reached: spent $1.0000"), 429],
    [new ModelNotConfigured("voyage-multimodal-3.5/1024 is not configured: VOYAGE_API_KEY is not set"), 503],
    [new InputRejected("api.test: HTTP 400: image too small"), 422],
    [new ProviderError("api.test: HTTP 500: upstream said key k123 was fine"), 502],
  ])("answers %s with %i and a message of its own", async (error, statusCode) => {
    const response = await post(fakeSearch(() => Promise.reject(error)), { text: "mug" });
    expect(response.statusCode).toBe(statusCode);
    expect(response.body).not.toContain(error.message);
  });

  it("answers 500 to an error it does not know, without its details", async () => {
    const response = await post(fakeSearch(() => Promise.reject(new Error("relation photo does not exist"))), { text: "mug" });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("photo");
  });
});

describe("searchFailure", () => {
  it("answers 504 for the search's own deadline only", () => {
    const signal = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
    expect(searchFailure(signal.reason, signal)?.statusCode).toBe(504);
    // The database failing after the deadline is not the provider's slowness
    expect(searchFailure(new Error("connection terminated"), signal)).toBeUndefined();
    expect(searchFailure(new ProviderError("api.test: HTTP 503"), signal)?.statusCode).toBe(502);
  });

  it("answers 504 for a nearest query past the database's timeout", () => {
    const failure = searchFailure(new SearchTimedOut("a nearest query ran past 4s"), new AbortController().signal);
    expect(failure).toEqual({ statusCode: 504, message: "the search took too long" });
  });
});

describe("loggedSearch", () => {
  it("logs the parse without the text or its English, and flags a request the API rejected", () => {
    const ok = loggedSearch({ ...empty, queryParse: {
      status: "ok", model: "claude-haiku-5-5", englishText: "red mug", products: ["red mug"], conditions: [], dropped: ["price"],
      usage: { inputTokens: 9, outputTokens: 3 },
      suggestedFilters: { sharedCategories: [], colors: ["red"], materials: [], price: null },
    } });
    expect(ok.logged.queryParse).toEqual({ model: "claude-haiku-5-5", status: "ok", usage: { inputTokens: 9, outputTokens: 3 }, dropped: ["price"] });
    expect(JSON.stringify(ok.logged)).not.toContain("red mug");
    expect(ok.warnings).toEqual([]);
    const rejected = loggedSearch({ ...empty, queryParse: {
      status: "unavailable", model: "claude-haiku-5-5", reason: "rejected", message: "HTTP 401 authentication_error",
    } });
    expect(rejected.isParseRejected).toBe(true);
    expect(rejected.warnings).toEqual(["the text was not parsed and went as it is"]);
  });

  it("logs each feature check by its counts or its reason, and warns of a failed one", () => {
    const usage = { inputTokens: 900, outputTokens: 20 };
    const checked = loggedSearch({ ...empty, featureChecks: [
      { status: "ok", model: "claude-haiku-5-5", checked: 48, fits: 5, against: 7, usage },
      { status: "unavailable", model: "claude-haiku-5-5", reason: "budget-spent", message: "the day's FEATURE_CHECK_BUDGET_USD is spent" },
    ] });
    expect(checked.logged.featureChecks).toEqual([
      { model: "claude-haiku-5-5", status: "ok", checked: 48, fits: 5, against: 7, usage },
      { model: "claude-haiku-5-5", status: "unavailable", reason: "budget-spent", message: "the day's FEATURE_CHECK_BUDGET_USD is spent" },
    ]);
    expect(checked.warnings).toEqual(["a feature check failed, its order stayed"]);
    expect(checked.isParseRejected).toBe(false);
  });

  it("warns of a name match that failed, and the browser never gets its message", () => {
    const failed = { ...empty, nameMatchFailure: "connection lost" };
    expect(loggedSearch(failed).warnings).toEqual(["the name match failed, the order went without it: connection lost"]);
    expect(browserAnswer(failed)).not.toHaveProperty("nameMatchFailure");
  });

  it("warns of a count of the exact conditions that failed, which the browser gets as no number", () => {
    const failed = { ...empty, countFailures: ["connection lost"] };
    expect(loggedSearch(failed).warnings).toEqual(["the exact conditions went without a count: connection lost"]);
    expect(browserAnswer(failed)).not.toHaveProperty("countFailures");
  });

  it("logs the timeouts of the lists and warns of each kind, an answer without them as before", () => {
    expect(loggedSearch(empty).logged).not.toHaveProperty("listTimeouts");
    const stopped = loggedSearch({ ...empty, isComplete: false });
    expect(stopped.warnings).toEqual(["a list through the index stopped short, the results may be incomplete"]);
    const listTimeouts = [
      { list: "photo", query: "count", outcome: "index" }, { list: "text-photo", query: "index", outcome: "left-out" },
    ] as const;
    const slow = loggedSearch({ ...empty, isComplete: false }, [...listTimeouts]);
    expect(slow.logged.listTimeouts).toEqual(listTimeouts);
    expect(slow.warnings).toEqual([
      "a list ran past its timeout and was left out, the results may be incomplete",
      "a count or an exact list ran past its timeout, the list went through the index",
    ]);
    // A list that went through the index and filled its rows: complete, and still a sign of a slow database
    const full = loggedSearch(empty, [{ list: "text-photo", query: "exact", outcome: "index" }]);
    expect(full.warnings).toEqual(["a count or an exact list ran past its timeout, the list went through the index"]);
  });
});

describe("loggedFilters", () => {
  it("logs the filters by their codes and numbers, a supplier's category paths by their count", () => {
    const logged = loggedFilters({
      scope: "all", sources: ["axpol"], categories: [{ source: "axpol", path: ["DRINKWARE", "my secret notes"] }],
      sharedCategories: ["drinkware.mugs"], minStock: 30_000, offers: ["sale"], volumeMl: { min: 300 }, materials: ["glass"],
      sizeCm: { max: [20, 10] },
    });
    expect(logged).toEqual({
      scope: "all", sources: ["axpol"], categories: 1, sharedCategories: ["drinkware.mugs"], minStock: 30_000, offers: ["sale"],
      volumeMl: { min: 300 }, materials: ["glass"], sizeCm: { max: [20, 10] },
    });
    expect(JSON.stringify(logged)).not.toContain("secret");
  });

  it("logs the suppliers' scope of a search without filters, and nothing else", () => {
    expect(JSON.parse(JSON.stringify(loggedFilters({})))).toEqual({ scope: "suppliers" });
  });
});

describe("loggedFailure", () => {
  const input = {
    model: "gemini-embedding-2/1536", text: "red mug", image: { bytes: png, info: { mimeType: "image/png", width: 64, height: 48 } },
    filters: { minStock: 30_000 }, limit: 24, parseQuery: true, matchCodes: true,
  } satisfies SearchInput;

  it("logs the filters and the lists' timeouts of a failed search, nothing of its text or photo", () => {
    const timeouts = [{ list: "image-photo", query: "index", outcome: "failed" }] as const;
    const logged = loggedFailure(new SearchTimedOut("a query of the search ran past its statement_timeout"), input, 504, [...timeouts]);
    expect(logged).toEqual({
      statusCode: 504, model: "gemini-embedding-2/1536", hasText: true, hasImage: true,
      filters: { scope: "suppliers", minStock: 30_000 }, listTimeouts: timeouts,
      error: { type: "SearchTimedOut", message: "a query of the search ran past its statement_timeout" },
    });
    const line = JSON.stringify(logged);
    expect(line).not.toContain("red mug");
    expect(line).not.toContain(png.toString("base64"));
  });

  it("logs no filters of a body refused before it was read", () => {
    const logged = loggedFailure(new Error("give a text, an image or both"), undefined, 400);
    expect(logged.filters).toBeUndefined();
    expect(logged).not.toHaveProperty("listTimeouts");
  });
});

describe("the log of a search", () => {
  // The route alone under a signed-in user, with every line its logger writes
  async function searchLogged(service: SearchService) {
    const lines: Record<string, unknown>[] = [];
    const write = (line: string) => {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    };
    const logging = Fastify({ logger: { level: "info", stream: { write } } });
    logging.decorateRequest("user", null);
    logging.addHook("onRequest", (request, _reply, done) => {
      request.user = { id: 1, login: "u1", role: "manager" };
      done();
    });
    registerSearchRoutes(logging, service);
    const response = await logging.inject({
      method: "POST", url: "/api/search",
      payload: { text: "red mug", image: png.toString("base64"), filters: { sources: ["axpol"], minStock: 30_000 } },
    });
    await logging.close();
    return { response, lines, text: JSON.stringify(lines) };
  }
  const filters = { scope: "suppliers", sources: ["axpol"], minStock: 30_000 };

  it("writes the filters and the lists' timeouts of an answered search as a warning, nothing of its text or photo", async () => {
    const leftOut = { list: "text-photo", query: "index", outcome: "left-out" } as const;
    const { response, lines, text } = await searchLogged({
      search: (_input, _signal, _onPaid, onListTimeout) => {
        onListTimeout?.(leftOut);
        return Promise.resolve({ ...empty, isComplete: false });
      },
      options: () => Promise.resolve(options),
    });
    expect(response.statusCode).toBe(200);
    const line = lines.find(({ msg }) => String(msg).startsWith("search: "));
    expect(line).toMatchObject({
      level: 40, msg: "search: a list ran past its timeout and was left out, the results may be incomplete", filters,
      listTimeouts: [leftOut], isComplete: false,
    });
    expect(text).not.toContain("red mug");
    expect(text).not.toContain(png.toString("base64"));
  });

  it("writes the filters and the timeout that failed a search, nothing of its text or photo", async () => {
    const failed = { list: "image-photo", query: "index", outcome: "failed" } as const;
    const { response, lines, text } = await searchLogged({
      search: (_input, _signal, _onPaid, onListTimeout) => {
        onListTimeout?.(failed);
        return Promise.reject(new SearchTimedOut("a query of the search ran past its statement_timeout"));
      },
      options: () => Promise.resolve(options),
    });
    expect(response.statusCode).toBe(504);
    const line = lines.find(({ msg }) => msg === "search failed");
    expect(line).toMatchObject({ level: 50, statusCode: 504, hasText: true, hasImage: true, filters, listTimeouts: [failed] });
    expect(text).not.toContain("red mug");
    expect(text).not.toContain(png.toString("base64"));
  });

  it("writes the lists' timeouts of a search that failed with an error of its own", async () => {
    const wentToIndex = { list: "photo", query: "count", outcome: "index" } as const;
    const { response, lines, text } = await searchLogged({
      search: (_input, _signal, _onPaid, onListTimeout) => {
        onListTimeout?.(wentToIndex);
        return Promise.reject(new Error("could not resize shared memory segment"));
      },
      options: () => Promise.resolve(options),
    });
    expect(response.statusCode).toBe(500);
    const line = lines.find(({ msg }) => msg === "search failed after its lists ran past their timeouts");
    expect(line).toMatchObject({ level: 50, filters, listTimeouts: [wentToIndex] });
    expect(text).not.toContain("red mug");
  });

  it("writes a search without timeouts as before, with its filters", async () => {
    const { lines } = await searchLogged(fakeSearch(() => Promise.resolve(empty)));
    const line = lines.find(({ msg }) => msg === "search");
    expect(line).toMatchObject({ level: 30, filters, isComplete: true });
    expect(line).not.toHaveProperty("listTimeouts");
  });
});

describe("the login", () => {
  it("answers 401 to a request without a session, before any search", async () => {
    const service = fakeSearch(() => Promise.resolve(empty));
    app = buildApp({ auth, search: service });
    for (const headers of [{}, { cookie: "session=stolen" }]) {
      const response = await app.inject({ method: "POST", url: "/api/search", headers, payload: { text: "mug" } });
      expect(response.statusCode).toBe(401);
      const options = await app.inject({ method: "GET", url: "/api/search/options", headers });
      expect(options.statusCode).toBe(401);
    }
    expect(service.inputs).toEqual([]);
  });

  it("has no search at all without the login", async () => {
    app = buildApp({ search: fakeSearch(() => Promise.resolve(empty)) });
    const response = await app.inject({ method: "POST", url: "/api/search", payload: { text: "mug" } });
    expect(response.statusCode).toBe(404);
  });
});

describe("the limit per minute", () => {
  const searchAs = (user: string, payload: Record<string, unknown>) => app?.inject({
    method: "POST", url: "/api/search", headers: { cookie: `session=${user}` }, payload,
  });

  it("answers 429 with the wait past the limit, per user, without searching", async () => {
    const service = fakeSearch(() => Promise.resolve(empty));
    app = buildApp({ auth, search: service, searchRatePerMinute: 2 });
    expect((await searchAs("u1", { text: "mug" }))?.statusCode).toBe(200);
    expect((await searchAs("u1", { text: "mug" }))?.statusCode).toBe(200);
    const refused = await searchAs("u1", { text: "mug" });
    expect(refused?.statusCode).toBe(429);
    expect(Number(refused?.headers["retry-after"])).toBeGreaterThan(0);
    expect(refused?.json()).toEqual({ error: "too many searches in a minute" });
    expect(service.inputs).toHaveLength(2);
    expect((await searchAs("u2", { text: "mug" }))?.statusCode).toBe(200);
  });

  it("refuses a user at the limit before reading the body, so a broken body of theirs is refused the same", async () => {
    const service = fakeSearch(() => Promise.resolve(empty));
    app = buildApp({ auth, search: service, searchRatePerMinute: 1 });
    expect((await searchAs("u1", { text: "mug" }))?.statusCode).toBe(200);
    // At the limit the 429 comes before the checks of the body would answer 400
    expect((await searchAs("u1", { text: " " }))?.statusCode).toBe(429);
    expect(service.inputs).toHaveLength(1);
  });

  it("counts only what would be paid for: a refused body does not spend the limit", async () => {
    app = buildApp({ auth, search: fakeSearch(() => Promise.resolve(empty)), searchRatePerMinute: 1 });
    expect((await searchAs("u1", { text: " " }))?.statusCode).toBe(400);
    expect((await searchAs("u1", { text: "mug", limit: 101 }))?.statusCode).toBe(400);
    expect((await searchAs("u1", { text: "mug" }))?.statusCode).toBe(200);
  });
});

describe("the journal of searches", () => {
  function journalOf(write: JournalWrite) {
    const journal = createSearchJournal(write);
    const searchAs = (service: SearchService, payload: Record<string, unknown>) => {
      app = buildApp({ auth, search: service, searchJournal: journal });
      return app.inject({ method: "POST", url: "/api/search", headers: { cookie: "session=u7" }, payload });
    };
    return { journal, searchAs };
  }

  it("keeps an answered search under the answer's searchId and the user, with the photo it embedded", async () => {
    const written: JournalEntry[] = [];
    const { journal, searchAs } = journalOf((entry) => {
      written.push(entry);
      return Promise.resolve();
    });
    const response = await searchAs(fakeSearch(() => Promise.resolve(empty)), { text: "red mug", image: png.toString("base64") });
    await journal.settle();
    expect(response.statusCode).toBe(200);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      searchId: response.json<{ searchId: string }>().searchId, userId: 7, queryText: "red mug", hasPhoto: true,
      photo: png, photoSizeBytes: png.length,
    });
  });

  it("keeps that an answer went without the list a timeout left out, and that another was complete", async () => {
    const written: JournalEntry[] = [];
    const { journal, searchAs } = journalOf((entry) => {
      written.push(entry);
      return Promise.resolve();
    });
    const withoutList = await searchAs({
      search: (_input, _signal, _onPaid, onListTimeout) => {
        onListTimeout?.({ list: "text", query: "count", outcome: "index" });
        onListTimeout?.({ list: "text-photo", query: "index", outcome: "left-out" });
        return Promise.resolve({ ...empty, isComplete: false });
      },
      options: () => Promise.resolve(options),
    }, { text: "mug" });
    await app?.close();
    const whole = await searchAs(fakeSearch(() => Promise.resolve(empty)), { text: "mug" });
    await journal.settle();
    expect([withoutList.statusCode, whole.statusCode]).toEqual([200, 200]);
    expect(written).toMatchObject([{ isComplete: false, leftOutLists: ["text-photo"] }, { isComplete: true, leftOutLists: [] }]);
  });

  it("answers the search when the journal fails", async () => {
    const { journal, searchAs } = journalOf(() => Promise.reject(new Error("connection lost")));
    const response = await searchAs(fakeSearch(() => Promise.resolve(empty)), { text: "mug" });
    await journal.settle();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ...browserAnswer(empty), searchId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string, settings: CODE_DEFAULT_SETTINGS,
      changedSettings: [],
    });
  });

  it("keeps nothing of a refused or failed search, which has no searchId", async () => {
    const written: JournalEntry[] = [];
    const { journal, searchAs } = journalOf((entry) => {
      written.push(entry);
      return Promise.resolve();
    });
    expect((await searchAs(fakeSearch(() => Promise.resolve(empty)), { text: " " })).statusCode).toBe(400);
    await app?.close();
    expect((await searchAs(fakeSearch(() => Promise.reject(new ProviderError("api.test: HTTP 500"))), { text: "mug" })).statusCode)
      .toBe(502);
    await journal.settle();
    expect(written).toEqual([]);
  });
});

describe("GET /api/search/options", () => {
  it("lists the models, sources and categories", async () => {
    app = buildApp({ auth, search: fakeSearch(() => Promise.resolve(empty)) });
    const response = await app.inject({ method: "GET", url: "/api/search/options", headers: SIGNED_IN });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(options);
  });

  it("is not there without a search", async () => {
    app = buildApp({ auth });
    const response = await app.inject({ method: "GET", url: "/api/search/options", headers: SIGNED_IN });
    expect(response.statusCode).toBe(404);
  });
});

describe("the costs of a search", () => {
  const usage = { inputTokens: 900, outputTokens: 40 };
  const spends: Spend[] = [
    { action: "search_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 1, textChars: 7, listUsd: 0.000_127 },
    { action: "search_reading", provider: "claude", model: "claude-haiku-5-5", ...usage, listUsd: 0.000_11 },
  ];
  const paid: SearchResponse = {
    ...empty, spends,
    queryParse: {
      status: "ok", model: "claude-haiku-5-5", englishText: "red mug", products: ["red mug"], conditions: [],
      suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null }, dropped: [], usage,
    },
    featureChecks: [{ status: "ok", model: "claude-haiku-5-5", checked: 48, fits: 3, against: 1, usage }],
  };

  function searchWith(costs: CostLedger) {
    app = buildApp({ auth, search: fakeSearch(() => Promise.resolve(paid)), costLedger: costs });
    return app.inject({ method: "POST", url: "/api/search", headers: SIGNED_IN, payload: { text: "red mug" } });
  }

  it("writes the paid actions under the answer's searchId, and answers without amounts or tokens", async () => {
    const recorded: { searchId: string; spends: Spend[] }[] = [];
    const response = await searchWith({
      recordSearch: (searchId, each) => {
        recorded.push({ searchId, spends: each });
        return Promise.resolve();
      },
    });
    expect(response.statusCode).toBe(200);
    const answer = response.json<Record<string, unknown> & { searchId: string }>();
    expect(recorded).toEqual([{ searchId: answer.searchId, spends }]);
    // Neither the list price nor what it was priced by: the owner's markup could be read from them
    expect(response.body).not.toMatch(/spends|usd|usage|tokens|markup/i);
    expect(answer.queryParse).toMatchObject({ status: "ok", englishText: "red mug" });
    expect(answer.featureChecks).toEqual([{ status: "ok", model: "claude-haiku-5-5", checked: 48, fits: 3, against: 1 }]);
  });

  it("answers the paid search when the ledger fails", async () => {
    const response = await searchWith({ recordSearch: () => Promise.reject(new Error("connection lost")) });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toMatch(/spends|usd|usage|tokens|markup/i);
  });

  it.each([
    [new SearchTimedOut("a nearest query ran past 4s"), 504],
    [new ProviderError("api.test: HTTP 500"), 502],
    [new InputRejected("api.test: HTTP 400: image too small"), 422],
    [new Error("relation photo does not exist"), 500],
  ])("writes the reading a search paid for before %s under a searchId of its own, and answers %i without amounts",
    async (error, statusCode) => {
      const { response, rows } = await searchIntoLedger(failingAfterReading(error));
      expect(response.statusCode).toBe(statusCode);
      expect(response.body).not.toMatch(/spends|usd|usage|tokens|markup|searchId/i);
      expect(rows).toEqual([{
        action: "search_reading", provider: "claude", model: "claude-haiku-5-5", ...usage, photos: 0, textChars: 0,
        listUsd: 0.000_11, markup: 3, searchId: expect.stringMatching(UUID) as string,
      }]);
    });

  it("writes nothing for a search that failed before it paid", async () => {
    const { response, rows } = await searchIntoLedger(fakeSearch(() => Promise.reject(new ProviderError("api.test: HTTP 500"))));
    expect(response.statusCode).toBe(502);
    expect(rows).toEqual([]);
  });

  it("answers a failed search with its own status when the ledger fails too", async () => {
    app = buildApp({
      auth, search: failingAfterReading(new ProviderError("api.test: HTTP 500")),
      costLedger: { recordSearch: () => Promise.reject(new Error("connection lost")) },
    });
    const response = await app.inject({ method: "POST", url: "/api/search", headers: SIGNED_IN, payload: { text: "red mug" } });
    expect(response.statusCode).toBe(502);
  });
});

// A search that fails after Claude's reading was paid for: its vectors never answered
function failingAfterReading(error: Error): SearchService {
  return {
    search: (_input, _signal, onPaid) => {
      onPaid?.([{ ...vectorsAtNothing }, { action: "search_reading", provider: "claude", model: "claude-haiku-5-5", inputTokens: 900,
        outputTokens: 40, listUsd: 0.000_11 }]);
      return Promise.reject(error);
    },
    options: () => Promise.resolve(options),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The vectors of a search whose call never answered: the ledger writes no row for them
const vectorsAtNothing: Spend = {
  action: "search_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 0, textChars: 0, listUsd: 0,
};

// A search for "red mug" through the real ledger, whose database keeps the rows it is given
async function searchIntoLedger(service: SearchService) {
  const rows: Record<string, unknown>[] = [];
  const db = {
    aiCost: {
      createMany: ({ data }: { data: Record<string, unknown>[] }) => {
        rows.push(...data);
        return Promise.resolve({ count: data.length });
      },
    },
  } as unknown as PrismaClient;
  app = buildApp({ auth, search: service, costLedger: createCostLedger(db, 3) });
  const response = await app.inject({ method: "POST", url: "/api/search", headers: SIGNED_IN, payload: { text: "red mug" } });
  return { response, rows };
}
