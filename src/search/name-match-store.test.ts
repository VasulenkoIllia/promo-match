import { describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { NAME_PAGE, NameIndexCache, readNameHits } from "./name-match-store.js";
import type { SourceScope } from "./scope.js";

// config.ts reads DATABASE_URL on import; the index does not need it here
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

function countingDb(failFirst = false): PrismaClient & { reads: number } {
  const db = {
    reads: 0,
    $queryRaw: () => {
      db.reads += 1;
      if (failFirst && db.reads === 1) return Promise.reject(new Error("connection lost"));
      return Promise.resolve([{ modelId: 1, sourceId: 1, names: ["Bavary mug"], descriptions: [null] }]);
    },
  };
  return db as unknown as PrismaClient & { reads: number };
}

interface NamedModel {
  modelId: number;
  sourceId: number;
  name: string;
}

// Suppliers of source 1, competitors of sources 30 and 31; every model passes the filters
function catalogueDb(suppliers: NamedModel[], competitors: NamedModel[]): PrismaClient & { groups: string[] } {
  const db = {
    groups: [] as string[],
    $queryRaw: (strings: readonly string[], ...values: unknown[]) => {
      const { sql, values: sent } = new Prisma.Sql(strings, values);
      if (!sql.includes('AS "names"')) return Promise.resolve((sent[0] as number[]).map((id) => ({ id })));
      const isSuppliers = sql.includes("s.kind = 'supplier'");
      db.groups.push(isSuppliers ? "suppliers" : "competitors");
      return Promise.resolve((isSuppliers ? suppliers : competitors).map(({ name, ...model }) => ({ ...model, names: [name], descriptions: [null] })));
    },
  };
  return db as unknown as PrismaClient & { groups: string[] };
}

describe("NameIndexCache", () => {
  it("reads the catalogue once for a state of its imports, and again after a new run", async () => {
    const db = countingDb();
    const cache = new NameIndexCache();
    const [first, second] = await Promise.all([cache.read(db, { 1: 10, 2: 20 }), cache.read(db, { 1: 10, 2: 20 })]);
    expect(first[0]).toBe(second[0]);
    expect(first.map((index) => index.modelsOf.get("bavary"))).toEqual([[1]]);
    expect(db.reads).toBe(1);
    await cache.read(db, { 1: 11, 2: 20 });
    expect(db.reads).toBe(2);
  });

  it("reads again after a read that failed", async () => {
    const db = countingDb(true);
    const cache = new NameIndexCache();
    await expect(cache.read(db, { 1: 10 })).rejects.toThrow("connection lost");
    expect((await cache.read(db, { 1: 10 }))[0]?.modelsOf.has("bavary")).toBe(true);
    expect(db.reads).toBe(2);
  });

  it("reads a big catalogue page by page, to its last model", async () => {
    const afterIds: unknown[] = [];
    const db = {
      $queryRaw: (strings: readonly string[], ...values: unknown[]) => {
        const sent = new Prisma.Sql(strings, values).values;
        const [afterId, limit] = [Number(sent.at(-2)), Number(sent.at(-1))];
        afterIds.push(afterId);
        const ids = Array.from({ length: NAME_PAGE + 1 }, (_, index) => index + 1).filter((id) => id > afterId).slice(0, limit);
        return Promise.resolve(ids.map((modelId) => ({ modelId, sourceId: 1, names: [`Bavary${modelId} mug`], descriptions: [null] })));
      },
    } as unknown as PrismaClient;
    const [index] = await new NameIndexCache().read(db, { 1: 10 });
    expect(afterIds).toEqual([0, NAME_PAGE]);
    expect(index?.wordsOf.size).toBe(NAME_PAGE + 1);
  });

  it("reads the names of a scope's sources alone, each group once", async () => {
    const db = catalogueDb([{ modelId: 1, sourceId: 1, name: "Bavary mug" }], [{ modelId: 30, sourceId: 30, name: "Bavary Tasse" }]);
    const cache = new NameIndexCache();
    await cache.read(db, { 1: 10 });
    await cache.read(db, { 1: 10 }, "suppliers");
    expect(db.groups).toEqual(["suppliers"]);
    await cache.read(db, { 1: 10 }, "all");
    await cache.read(db, { 1: 10 }, "competitors");
    expect(db.groups).toEqual(["suppliers", "competitors"]);
  });
});

describe("readNameHits", () => {
  it("keeps only the models named that pass the search's filters", async () => {
    const rows = [1, 2].map((modelId) => ({ modelId, sourceId: 1, names: [`Bavary mug ${modelId}`], descriptions: [null] }));
    // The index's read first, then the filters' with model 2 alone passing
    const answers: unknown[][] = [rows, [{ id: 2 }]];
    const db = { $queryRaw: () => Promise.resolve(answers.shift() ?? []) } as unknown as PrismaClient;
    expect(await readNameHits(db, new NameIndexCache(), "Bavary mug", { minStock: 500 }, { 1: 10 })).toEqual([2]);
    expect(answers).toEqual([]);
  });

  it("names a competitor's models where the scope shows them, and none among the suppliers", async () => {
    const db = catalogueDb([{ modelId: 1, sourceId: 1, name: "Bavary mug" }], [{ modelId: 30, sourceId: 30, name: "Bavary Tasse" }]);
    const named = (scope?: SourceScope) => readNameHits(db, new NameIndexCache(), "Bavary", { ...(scope ? { scope } : {}) }, { 1: 10 });
    expect(await named()).toEqual([1]);
    expect(await named("suppliers")).toEqual([1]);
    expect(await named("competitors")).toEqual([30]);
    expect(await named("all")).toEqual([1, 30]);
  });

  it("holds each competitor to its own names, so another's line of the same name silences none", async () => {
    // Source 31 names more than MAX_NAME_HITS models «Bavary», source 30 one
    const line = [40, 41, 42, 43].map((modelId) => ({ modelId, sourceId: 31, name: `Bavary Tasse ${modelId}` }));
    const db = catalogueDb([], [{ modelId: 30, sourceId: 30, name: "Bavary Tasse" }, ...line]);
    expect(await readNameHits(db, new NameIndexCache(), "Bavary", { scope: "competitors" }, { 30: 10 })).toEqual([30]);
  });
});
