import { describe, expect, it, vi } from "vitest";
import { emptyPhotoCounts } from "./photos.js";
import type { EmbeddingProvider } from "./provider.js";
import { embedRunCosts } from "./run.js";
import { emptyTextCounts } from "./texts.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "", config: {} }));

const provider = { code: "gemini", name: "gemini-embedding-2/1536" } as EmbeddingProvider;

describe("embedRunCosts", () => {
  it("makes a run one action of the ledger by what its budget counted, a competitor's apart", () => {
    const texts = { ...emptyTextCounts(), chars: 4_000 };
    const photos = { ...emptyPhotoCounts(), sent: 120 };
    const costs = embedRunCosts("axpol", provider, { spentUsd: 0.0152 }, texts, photos, 3);
    expect(costs).toEqual({
      spends: [{ action: "catalog_vectors", provider: "gemini", model: "gemini-embedding-2/1536", photos: 120, textChars: 4_000, listUsd: 0.0152 }],
      markup: 3,
    });
    expect(embedRunCosts("competitor-a", provider, { spentUsd: 0.01 }, texts, photos, 3).spends[0]?.action).toBe("competitor_vectors");
  });

  it("has nothing to write for a run stopped before its budget counted", () => {
    expect(embedRunCosts("axpol", provider, {}, emptyTextCounts(), emptyPhotoCounts(), 3).spends).toEqual([]);
  });
});
