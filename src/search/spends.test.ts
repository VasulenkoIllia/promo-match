import { describe, expect, it, vi } from "vitest";
import type { FeatureCheck } from "./feature-check.js";
import type { QueryParse } from "./query-parse.js";
import { NO_VECTORS, SearchSpends, searchSpends } from "./spends.js";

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

describe("SearchSpends", () => {
  it("sums the calls as they are paid into the same spends as the search's whole", () => {
    const spends = new SearchSpends("gemini-embedding-2/1536");
    spends.addReading(parse);
    spends.addVectors({ photos: 1, textChars: 0, listUsd: 0.000_24 });
    spends.addVectors({ photos: 0, textChars: 3, listUsd: 0.000_003 });
    spends.addCheck(check(1000));
    spends.addCheck(check(500));
    expect(spends.list()).toEqual(searchSpends("gemini-embedding-2/1536", { photos: 1, textChars: 3, listUsd: 0.000_243 }, parse,
      [check(1000), check(500)]));
  });

  it("has only the vectors, at nothing, before any call is paid", () => {
    expect(new SearchSpends("gemini-embedding-2/1536").list()).toEqual(searchSpends("gemini-embedding-2/1536", NO_VECTORS, null, []));
  });

  it("tells what is paid so far on each call paid", () => {
    const told: number[] = [];
    const spends = new SearchSpends("gemini-embedding-2/1536", (list) => told.push(list.filter((spend) => spend.listUsd > 0).length));
    spends.addReading(parse);
    spends.addVectors({ photos: 1, textChars: 0, listUsd: 0.000_24 });
    spends.addCheck(check(1000));
    expect(told).toEqual([1, 2, 3]);
  });
});
