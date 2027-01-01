import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { SearchTimedOut } from "../search/errors.js";
import { type CategoryChoice, codeChoices, measure, MIN_SHARE, nearestChoices, READ_TRIES, vote } from "./categories.js";

// config.ts reads DATABASE_URL on import, through the search's store; the vote needs none of it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "", config: {} }));

const nearest = (modelId: number, categoryId: number, share: number): CategoryChoice =>
  ({ modelId, categoryId, method: "nearest", share });

describe("vote", () => {
  it("takes the category most of the nearest are in, with its share", () => {
    expect(vote([3, 5, 5, 3, 5, 7, 5, 5, 3, 3])).toEqual({ categoryId: 5, share: 0.5 });
  });

  it("gives a tie to the category voted first, the nearer", () => {
    expect(vote([7, 3, 3, 7])).toEqual({ categoryId: 7, share: 0.5 });
  });

  it("has nothing to say without votes", () => {
    expect(vote([])).toBeNull();
  });
});

describe("codeChoices", () => {
  it("takes the paired suppliers' category, by models, a tie to the smaller id", () => {
    const choices = codeChoices([
      { modelId: 1, categoryId: 9, models: 1 },
      { modelId: 2, categoryId: 9, models: 1 }, { modelId: 2, categoryId: 4, models: 2 },
      { modelId: 3, categoryId: 8, models: 1 }, { modelId: 3, categoryId: 6, models: 1 },
    ]);
    expect([...choices.values()]).toEqual([
      { modelId: 1, categoryId: 9, method: "code", share: 1 },
      { modelId: 2, categoryId: 4, method: "code", share: 2 / 3 },
      { modelId: 3, categoryId: 6, method: "code", share: 0.5 },
    ]);
  });
});

describe("measure", () => {
  const groups = new Map([[10, 1], [11, 1], [20, 2]]);
  const byCode = new Map([1, 2, 3, 4, 5].map((modelId): [number, CategoryChoice] =>
    [modelId, { modelId, categoryId: 10, method: "code", share: 1 }]));

  it("counts the votes at the share that agree with the code, by category and by group", () => {
    const byNearest = new Map([
      [1, nearest(1, 10, 0.8)],
      [2, nearest(2, 11, 0.6)],
      [3, nearest(3, 20, MIN_SHARE)],
      [4, nearest(4, 10, 0.3)],
    ]);
    expect(measure(byCode, byNearest, (id) => groups.get(id))).toEqual({
      settled: 5, voted: 3, sameCategory: 1, sameGroup: 2, sameCategoryAnyShare: 2,
      pairs: [{ code: 10, nearest: 11, models: 1 }, { code: 10, nearest: 20, models: 1 }],
    });
  });
});

describe("nearestChoices", () => {
  const signal = new AbortController().signal;
  // A database whose first reads fail, one error each, and whose every later one finds model 1 in the category 5
  const failingFirst = (errors: Error[]) => {
    const reads = vi.fn(() => {
      const error = errors.shift();
      return error ? Promise.reject(error) : Promise.resolve([[], [{ modelId: 1, categoryId: 5, distance: 0.1 }]]);
    });
    return { reads, db: { $queryRaw: () => undefined, $transaction: reads } as unknown as PrismaClient };
  };
  const timeouts = (count: number) => Array.from({ length: count }, () => new SearchTimedOut("ran past its statement_timeout"));

  it("reads a batch again after a timeout, and says so", async () => {
    const { db, reads } = failingFirst(timeouts(2));
    const lines: string[] = [];
    const choices = await nearestChoices(db, [1], false, signal, (line) => lines.push(line));
    expect([...choices.values()]).toEqual([nearest(1, 5, 1)]);
    expect(reads).toHaveBeenCalledTimes(3);
    expect(lines).toHaveLength(2);
  });

  it("gives up after its last try, and at once on another error", async () => {
    const slow = failingFirst(timeouts(100));
    await expect(nearestChoices(slow.db, [1], false, signal, () => undefined)).rejects.toThrow(SearchTimedOut);
    expect(slow.reads).toHaveBeenCalledTimes(READ_TRIES);
    const missing = new Error("relation text_embedding does not exist");
    const broken = failingFirst([missing]);
    await expect(nearestChoices(broken.db, [1], false, signal, () => undefined)).rejects.toBe(missing);
    expect(broken.reads).toHaveBeenCalledTimes(1);
  });

  it("does not read again once it is told to stop", async () => {
    const stop = new AbortController();
    const { db, reads } = failingFirst(timeouts(100));
    await expect(nearestChoices(db, [1], false, stop.signal, () => stop.abort())).rejects.toThrow();
    expect(reads).toHaveBeenCalledTimes(1);
  });
});
