import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchOnlineDiscounts, type OnlineDiscount, parsePercent, saveOnlineDiscount } from "./online-discounts-api";

const saved: OnlineDiscount = {
  code: "competitor-c", name: "Shop C", percent: 5, defaultPercent: 3, updatedAt: "2026-12-28T20:00:00.000Z", updatedBy: "admin",
};

afterEach(() => vi.unstubAllGlobals());

describe("parsePercent", () => {
  it("takes a whole percent from 0 to 99 and nothing else", () => {
    expect(["0", " 3 ", "99"].map(parsePercent)).toEqual([0, 3, 99]);
    expect(["", "3.5", "3,5", "100", "-1", "3%"].map(parsePercent)).toEqual(Array(6).fill(null));
  });
});

describe("the calls", () => {
  it("take the server's answers and send the percent as a number", async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
      Promise.resolve(Response.json(init?.method === "PUT" ? saved : { competitors: [saved] })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchOnlineDiscounts(new AbortController().signal)).resolves.toEqual({ competitors: [saved] });
    await expect(saveOnlineDiscount("competitor-c", 5)).resolves.toEqual(saved);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/competitors/competitor-c/online-discount");
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('{"percent":5}');
  });
});
