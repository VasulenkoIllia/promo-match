import { describe, expect, it, vi } from "vitest";
import type { FeatureCheck } from "./feature-check.js";
import type { QueryParse } from "./query-parse.js";
import { NO_VECTORS, searchSpends } from "./spends.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const parse: QueryParse = {
  status: "ok", model: "claude-haiku-5-5", englishText: "mug", products: ["mug"], conditions: [],
  suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null }, dropped: [],
  usage: { inputTokens: 900, outputTokens: 40 },
};
const check = (inputTokens: number): FeatureCheck => ({
  status: "ok", model: "claude-haiku-5-5", checked: 48, fits: 1, against: 0, usage: { inputTokens, outputTokens: 20 },
});

describe("searchSpends", () => {
  it("gives the vectors, the reading and the checks apart, each with its units and list price", () => {
    const spends = searchSpends("gemini-embedding-2/1536", { photos: 2, textChars: 3, listUsd: 0.000_243 }, parse, [check(1000), check(500)]);
    expect(spends.map(({ listUsd, ...rest }) => ({ ...rest, listUsd: Math.round(listUsd * 1e12) / 1e12 }))).toEqual([
      { action: "search_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 2, textChars: 3, listUsd: 0.000_243 },
      { action: "search_reading", provider: "claude", model: "claude-haiku-5-5", inputTokens: 900, outputTokens: 40, listUsd: 0.000_11 },
      {
        action: "search_feature_check", provider: "claude", model: "claude-haiku-5-5", inputTokens: 1500, outputTokens: 40,
        listUsd: 0.000_17,
      },
    ]);
  });

  it("gives no reading for one kept from before and no check when none ran", () => {
    const spends = searchSpends("voyage-multimodal-3.5/1024", NO_VECTORS, { ...parse, usage: null }, []);
    expect(spends).toEqual([{ action: "search_vectors", provider: "voyage", model: "voyage-multimodal-3.5/1024", ...NO_VECTORS }]);
  });
});
