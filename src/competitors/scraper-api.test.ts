import { afterEach, describe, expect, it, vi } from "vitest";
import { feedPage, PAGE_LIMIT, ScraperClient, ScraperError, scraperBase, scraperUrl, scraperSources } from "./scraper-api.js";

const API_KEY = "scraper-api-key-of-promo-match";
const BASE = "https://scraper.example";
let urls: string[] = [];
let keys: (string | undefined)[] = [];

const item = (id: string, missing: string | null = null) =>
  ({ external_id: id, url: `https://shop-a.example/p-${id}`, data: { name: id }, missing_since: missing, last_seen_at: "2026-11-15T00:00:00Z" });
const page = (items: unknown[], hasMore: boolean, next: string | null) => ({ items, has_more: hasMore, next_cursor: next });

function serve(answers: (() => Response)[]): void {
  let index = 0;
  vi.stubGlobal("fetch", (input: URL, init: RequestInit) => {
    urls.push(input.href);
    keys.push((init.headers as Record<string, string>)["X-API-Key"]);
    const answer = answers[Math.min(index, answers.length - 1)];
    index += 1;
    return Promise.resolve(answer?.() ?? new Response("", { status: 500 }));
  });
}

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
const client = (secrets: string[] = []) => new ScraperClient(BASE, API_KEY, secrets, new AbortController().signal);

afterEach(() => {
  vi.unstubAllGlobals();
  urls = [];
  keys = [];
});

describe("scraperBase", () => {
  it("takes an https origin, plain http only on this machine", () => {
    expect(scraperBase("https://scraper.example").href).toBe("https://scraper.example/");
    expect(scraperBase("http://127.0.0.1:8000").href).toBe("http://127.0.0.1:8000/");
    for (const value of ["http://scraper.example", "https://scraper.example/v1", "https://u:p@scraper.example", "ftp://x", "nope"]) {
      expect(() => scraperBase(value)).toThrow(ScraperError);
    }
  });
});

describe("scraperUrl", () => {
  it("builds the sources' list and a source's feed only", () => {
    const base = scraperBase(BASE);
    expect(scraperUrl(base, "/v1/sources/source-a/items", { limit: "500" }).href)
      .toBe("https://scraper.example/v1/sources/source-a/items?limit=500");
    for (const path of ["/v1/sources/source-a/runs", "/v1/runs/1/cancel", "/v1/sources/-a/items",
      "/v1/sources/source-a/items/1/versions", "/v1/sources/source-a/items/../runs", "https://elsewhere.example/v1/sources"]) {
      expect(() => scraperUrl(base, path)).toThrow("is not a read path");
    }
  });
});

describe("feedPage and scraperSources", () => {
  it("reads a page and stops on one that is not the service's shape", () => {
    expect(feedPage(page([item("1", "2026-11-20T00:00:00Z")], false, "c1"))).toEqual({
      items: [{
        externalId: "1", url: "https://shop-a.example/p-1", data: { name: "1" }, missingSince: "2026-11-20T00:00:00Z",
        lastSeenAt: "2026-11-15T00:00:00.000Z",
      }],
      hasMore: false, nextCursor: "c1",
    });
    expect(() => feedPage({ items: [] })).toThrow(ScraperError);
    expect(() => feedPage(page([{ ...item("1"), data: "x" }], false, null))).toThrow("record 0 of the feed page");
    expect(() => feedPage(page([{ ...item("1"), external_id: "" }], false, null))).toThrow("record 0 of the feed page");
    expect(() => feedPage(page([{ ...item("1"), url: `https://shop-a.example/${"p".repeat(2048)}` }], false, null)))
      .toThrow("record 0 of the feed page");
    expect(() => feedPage(page(Array.from({ length: PAGE_LIMIT + 1 }, (_, index) => item(String(index))), false, null)))
      .toThrow(`over ${PAGE_LIMIT}`);
  });

  it("gives no date for a last_seen_at it cannot read", () => {
    expect(feedPage(page([{ ...item("1"), last_seen_at: "soon" }], false, null)).items[0]?.lastSeenAt).toBeNull();
  });

  it("reads the sources with their last run, none for a source never run", () => {
    expect(scraperSources({ sources: [
      { name: "source-a", is_enabled: true, last_run: { status: "succeeded", is_complete: false, finished_at: "2026-11-15T10:23:02Z" } },
      { name: "source-b", is_enabled: false, last_run: null },
    ] })).toEqual([
      { name: "source-a", isEnabled: true, lastRun: { status: "succeeded", isComplete: false, finishedAt: "2026-11-15T10:23:02.000Z" } },
      { name: "source-b", isEnabled: false, lastRun: null },
    ]);
    expect(() => scraperSources({ items: [] })).toThrow(ScraperError);
    for (const lastRun of [{ status: "succeeded" }, { status: "running", is_complete: false, finished_at: "later" }]) {
      expect(() => scraperSources({ sources: [{ name: "source-a", is_enabled: true, last_run: lastRun }] })).toThrow("last_run");
    }
  });
});

describe("ScraperClient", () => {
  it("reads every page by the cursor, the key in its header, a record met twice once with its later data", async () => {
    serve([json(page([item("1"), item("2")], true, "c1")), json(page([{ ...item("1"), data: { name: "new" } }], false, "c2"))]);
    const lines: string[] = [];
    const items = await client().allItems("source-a", (line) => lines.push(line));
    expect(items.map((each) => [each.externalId, each.data.name])).toEqual([["1", "new"], ["2", "2"]]);
    expect(urls).toEqual([
      "https://scraper.example/v1/sources/source-a/items?limit=500",
      "https://scraper.example/v1/sources/source-a/items?limit=500&cursor=c1",
    ]);
    expect(keys).toEqual([API_KEY, API_KEY]);
    expect(lines).toEqual(["source-a: 2 records (3 received) in 2 pages of the collection service"]);
  });

  it("stops when more pages are promised without a new cursor, or with one given before", async () => {
    serve([json(page([item("1")], true, "c1")), json(page([], true, "c1"))]);
    await expect(client().allItems("source-a", () => undefined)).rejects.toThrow("page 2: more records promised without a new cursor");
    serve([json(page([item("1")], true, "c1")), json(page([item("2")], true, "c2")), json(page([], true, "c1"))]);
    await expect(client().allItems("source-a", () => undefined)).rejects.toThrow("page 3: more records promised without a new cursor");
  });

  it("names the page of a record it cannot read", async () => {
    serve([json(page([item("1")], true, "c1")), json(page([{ ...item("2"), data: null }], false, null))]);
    await expect(client().allItems("source-a", () => undefined)).rejects.toThrow("source-a page 2: record 0 of the feed page");
  });

  it("retries a busy service, stops on a refusal without the key in the error", async () => {
    serve([json({ error: { code: "database_unavailable" } }, 503), json(page([], false, null))]);
    await expect(client().allItems("source-b", () => undefined)).resolves.toEqual([]);
    expect(urls).toHaveLength(2);
    serve([() => new Response(`{"error":{"code":"unauthorized","message":"key ${API_KEY}"}}`, { status: 401 })]);
    const error = await client().sources().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ScraperError);
    expect(String(error)).toContain("HTTP 401");
    expect(String(error)).not.toContain(API_KEY);
  });

  it("stops on an answer that is not JSON", async () => {
    serve([() => new Response("<html>")]);
    await expect(client().sources()).rejects.toThrow("sources: the answer is not JSON");
  });
});
