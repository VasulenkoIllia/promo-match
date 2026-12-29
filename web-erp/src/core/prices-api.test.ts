import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { fetchProductPrices, isAnswerLost, type ProductPrices } from "./prices-api";

afterEach(() => vi.unstubAllGlobals());

const read = (body: string, status: number) => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(body, { status }))));
  return fetchProductPrices(7, new AbortController().signal);
};

describe("a product's prices", () => {
  it("are none by the app's own 404, and an error by a bare one of the proxy before it", async () => {
    expect(await read(JSON.stringify({ error: "no such model, or its prices are not collected on request" }), 404)).toBeNull();
    await expect(read("404 page not found", 404)).rejects.toBeInstanceOf(ApiError);
  });

  it("stay the ones on screen while their order goes on, and are the server's once it is over", async () => {
    const order = { createdAt: "2026-12-23T10:00:00.000Z" };
    const shown = { order, prices: { collectedAt: "2026-12-22T10:00:00.000Z" } } as ProductPrices;
    const answer = vi.fn((url: string) => Promise.resolve(new Response(url.endsWith("?following=2026-12-23T10%3A00%3A00.000Z")
      ? JSON.stringify({ order }) : JSON.stringify({ order: null, prices: null }))));
    vi.stubGlobal("fetch", answer);
    const { signal } = new AbortController();
    expect((await fetchProductPrices(7, signal, shown))?.prices).toBe(shown.prices);
    expect((await fetchProductPrices(7, signal))?.prices).toBeNull();
    answer.mockResolvedValueOnce(new Response(JSON.stringify({ order: null, prices: null })));
    expect((await fetchProductPrices(7, signal, shown))?.prices).toBeNull();
  });

  it("may have been ordered when the answer is lost, and were not when the server refused", () => {
    for (const kind of ["network", "timeout", "bad-answer"] as const) expect(isAnswerLost(new ApiError({ kind })), kind).toBe(true);
    expect(isAnswerLost(new ApiError({ kind: "status", status: 502, detail: null }))).toBe(true);
    expect(isAnswerLost(new ApiError({ kind: "status", status: 400, detail: null }))).toBe(false);
    expect(isAnswerLost(new ApiError({ kind: "limited", retryAfterSeconds: 5 }))).toBe(false);
    expect(isAnswerLost(new Error("other"))).toBe(false);
  });
});
