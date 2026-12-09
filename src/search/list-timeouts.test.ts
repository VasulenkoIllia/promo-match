// A list of a search past its statement_timeout through the index (src/search/search.ts, readListBeside): which list's
// timeout the search outlives, and what its answer then says of itself. The scans and the counts: search.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { NO_CONDITIONS } from "./conditions.js";
import { SearchTimedOut } from "./errors.js";
import type { QueryParse } from "./query-parse.js";
import type { ListName } from "./rank.js";
import { searchInput, type SearchInput } from "./request.js";
import { createSearchService, DailyBudget, type ListTimeout, QueryEmbedder } from "./search.js";

// config.ts reads DATABASE_URL on import; the search itself does not need it here
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

// The image's vector and the text's differ, so a list knows which input it compares
const IMAGE_VECTOR = "[1,0]";
const provider: EmbeddingProvider = {
  code: "gemini", name: "gemini-embedding-2/1536", dimensions: 2, maxImagesPerRequest: 1, maxTextsPerRequest: 1, maxImageBytesPerRequest: 1,
  maxImagePixels: 1, priceUsd: () => 0,
  embedImages: () => Promise.resolve({ vectors: [[1, 0]], usage: {} }),
  embedTexts: () => Promise.resolve({ vectors: [[0, 1]], usage: {} }),
};
const image = { bytes: Buffer.from("x"), info: { mimeType: "image/jpeg" as const, width: 10, height: 10 } };
const reading: QueryParse = {
  status: "ok", model: "claude-haiku-5-5", englishText: "red mug", products: ["red mug"], conditions: [NO_CONDITIONS],
  suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null }, dropped: [], usage: null,
};
const timedOut = new Prisma.PrismaClientKnownRequestError("canceling statement due to statement timeout", {
  code: "P2010", clientVersion: "7.10.0", meta: { driverAdapterError: { cause: { originalCode: "57014" } } },
});

// A database where every list finds models 1 and 2 and has more candidates than an exact list takes, so it goes through
// the index; the lists named run past their timeout, by either scan
function slowDb(slow: ListName[]): PrismaClient {
  const answer = ({ sql, values }: Prisma.Sql): Promise<unknown[]> => {
    if (sql.includes("AS candidates")) return Promise.resolve([{ candidates: values.at(-1) }]);
    if (sql.includes("AS distance")) {
      const isPhoto = sql.includes("FROM photo_embedding");
      const name: ListName = `${values.includes(IMAGE_VECTOR) ? "image" : "text"}-${isPhoto ? "photo" : "text"}`;
      if (slow.includes(name)) return Promise.reject(timedOut);
      return Promise.resolve([1, 2].map((modelId) => ({ modelId, photoId: modelId * 10, imageSha256: `p${modelId}`, distance: 0.1 })));
    }
    if (!sql.includes("\"sourceName\"")) return Promise.resolve([]);
    return Promise.resolve([1, 2].map((id) => (
      { id, sourceCode: "axpol", sourceName: "Axpol", code: `M${id}`, name: `Mug ${id}`, category: [], coverPhotoUrl: null })));
  };
  return {
    // A tagged template is put together as Prisma does it, the fragments inside it included
    $queryRaw: (query: readonly string[] | Prisma.Sql, ...values: unknown[]) =>
      answer(query instanceof Prisma.Sql ? query : new Prisma.Sql(query, values)),
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaClient;
}

// A photo with a text beside it unless the input says otherwise, with the timeouts the search tells of
function search(slow: ListName[], input: Partial<SearchInput> = {}) {
  const told: ListTimeout[] = [];
  const service = createSearchService(slowDb(slow), new QueryEmbedder(new DailyBudget(1), () => provider),
    { parse: () => Promise.resolve(reading) });
  const response = service.search(searchInput({ text: "червона чашка", image, filters: {}, ...input }), AbortSignal.timeout(1000),
    undefined, (timeout) => told.push(timeout));
  return { told, response };
}

const leftOut = (list: ListName): ListTimeout => ({ list, query: "index", outcome: "left-out" });
const failed = (list: ListName): ListTimeout => ({ list, query: "index", outcome: "failed" });

describe("a list past its timeout through the index", () => {
  it("is left out beside a photo when it is the text's list of texts, and the answer gives no confidence", async () => {
    const whole = await search([]).response;
    expect(whole.results.map((result) => result.modelId).sort()).toEqual([1, 2]);
    expect(whole.results.every((result) => result.confidence !== null)).toBe(true);
    const { told, response } = search(["text-text"]);
    const answer = await response;
    expect(told).toEqual([leftOut("text-text")]);
    expect(answer.isComplete).toBe(false);
    expect(answer.lists).toEqual(["image-photo", "image-text", "text-photo", "text-text"]);
    expect(answer.results.map((result) => result.modelId).sort()).toEqual([1, 2]);
    // The confidence of a text was fit with this list: without it nothing was measured
    expect(answer.results.map((result) => result.confidence)).toEqual([null, null]);
  });

  it("fails the search beside a text when it is the photo's list of photos, and tells of the other list it had left out", async () => {
    const alone = search(["image-photo"]);
    await expect(alone.response).rejects.toThrow(SearchTimedOut);
    expect(alone.told).toEqual([failed("image-photo")]);
    const both = search(["image-photo", "text-photo"]);
    await expect(both.response).rejects.toThrow(SearchTimedOut);
    expect(both.told).toHaveLength(2);
    expect(both.told).toEqual(expect.arrayContaining([failed("image-photo"), leftOut("text-photo")]));
  });

  it("leaves a text alone its confidence without the list of photos", async () => {
    const { told, response } = search(["text-photo"], { image: undefined });
    const answer = await response;
    expect(told).toEqual([leftOut("text-photo")]);
    expect(answer.isComplete).toBe(false);
    expect(answer.results).toHaveLength(2);
    expect(answer.results.every((result) => result.confidence !== null)).toBe(true);
  });

  it("follows the same lists when the text gives the photo's details", async () => {
    const byPhoto = search(["image-photo"], { isPhotoRefine: true });
    await expect(byPhoto.response).rejects.toThrow(SearchTimedOut);
    expect(byPhoto.told).toEqual([failed("image-photo")]);
    const beside = search(["image-text"], { isPhotoRefine: true });
    expect((await beside.response).results).toHaveLength(2);
    expect(beside.told).toEqual([leftOut("image-text")]);
    // The text's lists are exact over the photo's models: past its timeout one is left out, and nothing was measured
    const byText = search(["text-text"], { isPhotoRefine: true });
    expect((await byText.response).results.map((result) => result.confidence)).toEqual([null, null]);
    expect(byText.told).toEqual([{ list: "text-text", query: "exact", outcome: "left-out" }]);
  });
});
