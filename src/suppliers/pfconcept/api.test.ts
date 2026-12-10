import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_FEEDS, readFeed, tokenFeedUrl } from "./api.js";

// config.ts reads DATABASE_URL on import; api.ts needs only its ConfigError
vi.mock("../../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

// A made-up token: the real ones are secrets in .env
const TOKEN = "fake_token_for_tests_0000";
const signal = new AbortController().signal;

function errorOf(run: () => unknown): string {
  try {
    run();
  } catch (caught) {
    return String(caught);
  }
  return "";
}

describe("tokenFeedUrl", () => {
  it("reads PF Concept's http address over https and keeps the token apart", () => {
    const feed = tokenFeedUrl("prices", `http://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml`);
    expect(feed.url.href).toBe(`https://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml`);
    expect(feed.token).toBe(TOKEN);
    expect(tokenFeedUrl("stock", `https://www.pfconcept.com/portal/datafeed/stockfeed_${TOKEN}_v3.xml`).token).toBe(TOKEN);
  });

  it("refuses another host, file, login or query, without echoing the address", () => {
    const bad = [
      `https://pfconcept.example/portal/datafeed/pricefeed_${TOKEN}_v3.xml`,
      `https://www.pfconcept.com/portal/datafeed/stockfeed_${TOKEN}_v3.xml`,
      `https://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml?x=1`,
      `https://user:pass@www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml`,
      `https://www.pfconcept.com:8443/portal/datafeed/pricefeed_${TOKEN}_v3.xml`,
      `ftp://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml`,
      `https://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}%2F.._v3.xml`,
      TOKEN,
    ];
    for (const value of bad) {
      const error = errorOf(() => tokenFeedUrl("prices", value));
      expect(error).toContain("PFCONCEPT_PRICE_FEED_URL must be https://www.pfconcept.com/portal/datafeed/pricefeed_<token>_v3.xml");
      expect(error).not.toContain(TOKEN);
    }
  });
});

describe("readFeed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the public product feed with its last-modified", async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response("<pfcProdfeed/>", {
      status: 200, headers: { "last-modified": "Thu, 10 Dec 2026 01:06:47 GMT" },
    })));
    vi.stubGlobal("fetch", fetch);
    const file = await readFeed("pfconcept products en", PRODUCT_FEEDS.en, [], signal);
    expect(file).toEqual({ xml: "<pfcProdfeed/>", bytes: 14, lastModified: "Thu, 10 Dec 2026 01:06:47 GMT" });
    expect(String(fetch.mock.calls[0]?.at(0))).toBe("https://www.pfconcept.com/portal/datafeed/productfeed_en_v3.xml");
  });

  it("scrubs the token from a failure that quotes the address", async () => {
    const { url } = tokenFeedUrl("prices", `https://www.pfconcept.com/portal/datafeed/pricefeed_${TOKEN}_v3.xml`);
    // A TypeError without a cause is not retried (../http.ts), so the test does not wait
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError(`invalid request to ${url.href}`))));
    const error = await readFeed("pfconcept prices", url, [TOKEN], signal).catch((caught: unknown) => caught);
    expect(String(error)).toContain("pfconcept prices: invalid request to https://www.pfconcept.com/portal/datafeed/pricefeed_<redacted>_v3.xml");
    expect(String(error)).not.toContain(TOKEN);
  });

  it("names the status of a refusal and never the address", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Not Found", { status: 404 }))));
    const { url } = tokenFeedUrl("stock", `https://www.pfconcept.com/portal/datafeed/stockfeed_${TOKEN}_v3.xml`);
    const error = await readFeed("pfconcept stock", url, [TOKEN], signal).catch((caught: unknown) => caught);
    expect(String(error)).toBe("Error: pfconcept stock: HTTP 404");
  });
});
