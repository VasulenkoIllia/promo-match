// «Лише точні збіги» on the search itself (src/search/search.ts): what holds its lists and what the answer tells
import { describe, expect, it, vi } from "vitest";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { NO_CONDITIONS } from "./conditions.js";
import type { ExactConditions } from "./exact.js";
import type { QueryParse } from "./query-parse.js";
import type { Conditions } from "./query-parse-contract.js";
import { searchInput } from "./request.js";
import { createSearchService, DailyBudget, QueryEmbedder } from "./search.js";

// config.ts reads DATABASE_URL on import; the search itself does not need it here
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const provider: EmbeddingProvider = {
  code: "gemini", name: "gemini-embedding-2/1536", dimensions: 2, maxImagesPerRequest: 1, maxTextsPerRequest: 1, maxImageBytesPerRequest: 1,
  maxImagePixels: 1, priceUsd: () => 0,
  embedImages: () => Promise.resolve({ vectors: [[1, 0]], usage: {} }),
  embedTexts: () => Promise.resolve({ vectors: [[0, 1]], usage: {} }),
};

const volumes: Record<number, number | null> = { 1: 480, 2: null, 3: 500, 4: 900 };
const HELD = "m.volume_ml >=";
const HELD_TO_PRICE = "(m.id + 0) = ANY(";

// A catalogue of bottles by volumes; the text list finds all of them, the one of 500 ml when held to the condition, or the
// two a price of the text lets through
function bottlesDb(countError?: Error) {
  const order: string[] = [];
  const answer = (sql: string): unknown[] | Error => {
    const isHeld = sql.includes(HELD);
    if (sql.includes("HAVING min(pr.amount)")) return [{ id: 2 }, { id: 4 }];
    if (sql.includes("AS together")) return countError ?? [{ models: [1], together: 1 }];
    if (sql.includes("AS candidates")) {
      order.push(isHeld ? "count held" : "count");
      return [{ candidates: 0 }];
    }
    if (sql.includes("sc.category_id AS id")) return [{ id: 4 }];
    if (sql.includes("IS NOT TRUE") && countError) return countError;
    if (sql.includes("volume_ml AS")) {
      return Object.entries(volumes).filter(([id]) => !sql.includes("IS NOT TRUE") || id !== "3").map(([id, volumeMl]) =>
        ({ id: Number(id), volumeMl, materials: [], sizesCm: [], printTechniques: [], sheets: null, gsm: null }));
    }
    if (sql.includes("\"sourceName\"")) {
      return Object.keys(volumes).map((id) => ({
        id: Number(id), sourceCode: "axpol", sourceName: "Axpol", code: `M${id}`, name: `Bottle ${id}`, category: [], coverPhotoUrl: null,
      }));
    }
    if (sql.includes("AS distance") && sql.includes("FROM text_embedding")) {
      return (isHeld ? [3] : sql.includes(HELD_TO_PRICE) ? [2, 4] : [1, 2, 3, 4]).map((modelId, index) => ({ modelId, distance: 0.1 + index / 100 }));
    }
    return [];
  };
  const db = {
    $queryRaw: (query: readonly string[] | Prisma.Sql, ...values: unknown[]) => {
      const rows = answer((query instanceof Prisma.Sql ? query : new Prisma.Sql(query, values)).sql);
      return rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows);
    },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaClient;
  return { db, order };
}

const about500: Conditions = { ...NO_CONDITIONS, volumeMl: { min: 500, max: 500 } };
const read = (conditions: Conditions[]): QueryParse => ({
  status: "ok", model: "claude-haiku-5-5", englishText: "bottle", products: conditions.map((_, index) => `bottle ${index}`), conditions,
  suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null }, dropped: [], usage: null,
});
const unread: QueryParse = { status: "unavailable", model: "claude-haiku-5-5", reason: "timed-out", message: "no answer within 10000 ms" };

async function searchBottles(exactConditions: ExactConditions | undefined, parse: QueryParse = read([about500]), countError?: Error) {
  const { db, order } = bottlesDb(countError);
  const parser = {
    parse: () => {
      order.push("read");
      return Promise.resolve(parse);
    },
  };
  const response = await createSearchService(db, new QueryEmbedder(new DailyBudget(1), () => provider), parser)
    .search(searchInput({ text: "пляшка 500 мл", filters: {}, ...(exactConditions ? { exactConditions } : {}) }), AbortSignal.timeout(1000));
  return { response, order, ids: response.results.map(({ modelId }) => modelId) };
}

describe("a search held to the conditions of its text", () => {
  it("shows only what the catalogue confirms, from the first search, and says how many it hides for want of data", async () => {
    const { response, ids, order } = await searchBottles("all");
    expect(ids).toEqual([3]);
    // 480 and 900 ml go against 500, one model says nothing
    expect(response.exact).toEqual({ conditions: [{ key: "volumeMl", models: 1, isHeld: true }], together: 1, hidden: 1 });
    expect(order[0]).toBe("read");
    expect(order.slice(1)).toEqual(["count held", "count held"]);
  });

  it("answers without the numbers when the counts fail: the vectors are paid for by then", async () => {
    const { response, ids } = await searchBottles("all", read([about500]), new Error("connection lost"));
    expect(ids).toEqual([3]);
    expect(response.exact).toEqual({ conditions: [{ key: "volumeMl", models: null, isHeld: true }], together: null, hidden: null });
    expect(response.countFailures).toEqual(["connection lost", "connection lost"]);
  });

  it("without the switch shows all, in the same order, with the counts and what is only near", async () => {
    const { response, ids } = await searchBottles(undefined);
    expect(ids).toEqual([1, 2, 3, 4]);
    expect(response.exact).toEqual({ conditions: [{ key: "volumeMl", models: 1, isHeld: false }], together: 1, hidden: null });
    expect(response.results.map(({ conditionMatch, nearConditions }) => [conditionMatch?.volumeMl, nearConditions]))
      .toEqual([["fits", ["volumeMl"]], ["unknown", []], ["fits", []], ["against", []]]);
  });

  it("holds the results to the price the text names, and without the switch leaves them all in their order", async () => {
    const upTo10 = read([{ ...NO_CONDITIONS, priceEur: { min: null, max: 10 } }]);
    const held = await searchBottles("all", upTo10);
    expect(held.ids).toEqual([2, 4]);
    expect(held.response.exact?.conditions).toEqual([{ key: "priceEur", models: 1, isHeld: true }]);
    const all = await searchBottles(undefined, upTo10);
    expect(all.ids).toEqual([1, 2, 3, 4]);
    expect(all.response.exact?.conditions).toEqual([{ key: "priceEur", models: 1, isHeld: false }]);
  });

  it("holds nothing when the ticked condition is not of this text", async () => {
    const { response, ids } = await searchBottles(["gsm"]);
    expect(ids).toEqual([1, 2, 3, 4]);
    expect(response.exact?.conditions).toEqual([{ key: "volumeMl", models: 1, isHeld: false }]);
  });

  it("holds nothing for several products or a text not read, and says neither has its conditions", async () => {
    const several = await searchBottles("all", read([about500, NO_CONDITIONS]));
    expect([several.ids.length, several.response.exact]).toEqual([4, null]);
    const failed = await searchBottles("all", unread);
    expect([failed.ids.length, failed.response.exact]).toEqual([4, null]);
  });

  it("says the text names no condition apart from a text that could not be read", async () => {
    expect((await searchBottles("all", read([NO_CONDITIONS]))).response.exact).toEqual({ conditions: [], together: null, hidden: null });
  });
});
