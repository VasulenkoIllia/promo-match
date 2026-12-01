import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createCostLedger, runCostWrites, type Spend } from "./ledger.js";
import { aiCostMarkup, DEFAULT_AI_COST_MARKUP } from "./markup.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

// What the ledger hands the database, without one
function fakeDb() {
  const createMany = vi.fn<(args: unknown) => Promise<{ count: number }>>(() => Promise.resolve({ count: 0 }));
  const upsert = vi.fn((args: unknown) => args);
  return { db: { aiCost: { createMany, upsert } } as unknown as PrismaClient, createMany, upsert };
}

const reading: Spend = {
  action: "search_reading", provider: "claude", model: "claude-haiku-5-5", inputTokens: 900, outputTokens: 40, listUsd: 0.000_11,
};
const keptVectors: Spend = { action: "search_vectors", provider: "gemini", model: "gemini-embedding-2/1536", listUsd: 0 };

describe("aiCostMarkup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is 3 when AI_COST_MARKUP is empty, and the owner's value otherwise", () => {
    vi.stubEnv("AI_COST_MARKUP", "");
    expect(aiCostMarkup()).toBe(DEFAULT_AI_COST_MARKUP);
    vi.stubEnv("AI_COST_MARKUP", "2.5");
    expect(aiCostMarkup()).toBe(2.5);
  });

  it.each(["0.5", "abc", "-3", "10000", "Infinity", "0x10", "1e2", "1.00004"])(
    "refuses %s, which would sell under the list price or is no plain markup", (value) => {
    vi.stubEnv("AI_COST_MARKUP", value);
    expect(() => aiCostMarkup()).toThrow(/AI_COST_MARKUP/);
  });
});

describe("createCostLedger", () => {
  it("writes each paid action of a search with its searchId and the markup it was made with, skipping what cost nothing", async () => {
    const { db, createMany } = fakeDb();
    await createCostLedger(db, 3).recordSearch("3f1c0000-0000-4000-8000-000000000000", [keptVectors, reading]);
    expect(createMany).toHaveBeenCalledWith({
      data: [{
        action: "search_reading", provider: "claude", model: "claude-haiku-5-5", inputTokens: 900, outputTokens: 40, photos: 0,
        textChars: 0, listUsd: 0.000_11, markup: 3, searchId: "3f1c0000-0000-4000-8000-000000000000",
      }],
      skipDuplicates: true,
    });
  });

  it("keeps the markup of the moment in the row: a ledger made after a change writes the new one, the old rows keep theirs", async () => {
    const { db, createMany } = fakeDb();
    await createCostLedger(db, 3).recordSearch("a", [reading]);
    await createCostLedger(db, 4).recordSearch("b", [reading]);
    const markups = createMany.mock.calls.map(([args]) => (args as { data: { markup: number }[] }).data[0]?.markup);
    expect(markups).toEqual([3, 4]);
  });

  it("writes nothing for a search that paid for nothing", async () => {
    const { db, createMany } = fakeDb();
    await createCostLedger(db, 3).recordSearch("a", [keptVectors]);
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe("runCostWrites", () => {
  it("writes a run's action over its row, so a run closed twice keeps one", () => {
    const { db, upsert } = fakeDb();
    const vectors: Spend = {
      action: "catalog_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 120, textChars: 4_000, listUsd: 0.0152,
    };
    expect(runCostWrites(db, 42, [vectors, { ...vectors, action: "competitor_translation", listUsd: 0 }], 3)).toHaveLength(1);
    const row = {
      action: "catalog_vectors", provider: "gemini", model: "gemini-embedding-2/1536", inputTokens: 0, outputTokens: 0, photos: 120,
      textChars: 4_000, listUsd: 0.0152, markup: 3, syncRunId: 42,
    };
    expect(upsert).toHaveBeenCalledWith({ where: { syncRunId_action: { syncRunId: 42, action: "catalog_vectors" } }, create: row, update: row });
  });
});
