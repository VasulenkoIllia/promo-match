import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { fetchProductPrices, isAnswerLost } from "./prices-api";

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

  it("may have been ordered when the answer is lost, and were not when the server refused", () => {
    for (const kind of ["network", "timeout", "bad-answer"] as const) expect(isAnswerLost(new ApiError({ kind })), kind).toBe(true);
    expect(isAnswerLost(new ApiError({ kind: "status", status: 502, detail: null }))).toBe(true);
    expect(isAnswerLost(new ApiError({ kind: "status", status: 400, detail: null }))).toBe(false);
    expect(isAnswerLost(new ApiError({ kind: "limited", retryAfterSeconds: 5 }))).toBe(false);
    expect(isAnswerLost(new Error("other"))).toBe(false);
  });
});
