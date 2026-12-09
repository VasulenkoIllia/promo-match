import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { NameIndexCache, readNameHits } from "./name-match-store.js";

// config.ts reads DATABASE_URL on import; the index does not need it here
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

function countingDb(failFirst = false): PrismaClient & { reads: number } {
  const db = {
    reads: 0,
    $queryRaw: () => {
      db.reads += 1;
      if (failFirst && db.reads === 1) return Promise.reject(new Error("connection lost"));
      return Promise.resolve([{ modelId: 1, names: ["Bavary mug"], descriptions: [null] }]);
    },
  };
  return db as unknown as PrismaClient & { reads: number };
}

describe("NameIndexCache", () => {
  it("reads the catalogue once for a state of its imports, and again after a new run", async () => {
    const db = countingDb();
    const cache = new NameIndexCache();
    const [first, second] = await Promise.all([cache.read(db, { 1: 10, 2: 20 }), cache.read(db, { 1: 10, 2: 20 })]);
    expect(first).toBe(second);
    expect(first.modelsOf.get("bavary")).toEqual([1]);
    expect(db.reads).toBe(1);
    await cache.read(db, { 1: 11, 2: 20 });
    expect(db.reads).toBe(2);
  });

  it("reads again after a read that failed", async () => {
    const db = countingDb(true);
    const cache = new NameIndexCache();
    await expect(cache.read(db, { 1: 10 })).rejects.toThrow("connection lost");
    expect((await cache.read(db, { 1: 10 })).modelsOf.has("bavary")).toBe(true);
    expect(db.reads).toBe(2);
  });
});

describe("readNameHits", () => {
  it("keeps only the models named that pass the search's filters", async () => {
    const rows = [1, 2].map((modelId) => ({ modelId, names: [`Bavary mug ${modelId}`], descriptions: [null] }));
    // The index's read first, then the filters' with model 2 alone passing
    const answers: unknown[][] = [rows, [{ id: 2 }]];
    const db = { $queryRaw: () => Promise.resolve(answers.shift() ?? []) } as unknown as PrismaClient;
    expect(await readNameHits(db, new NameIndexCache(), "Bavary mug", { minStock: 500 }, { 1: 10 })).toEqual([2]);
    expect(answers).toEqual([]);
  });
});
