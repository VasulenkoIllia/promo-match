import { afterEach, describe, expect, it, vi } from "vitest";
import { fileUrl, readFile, strickerAccessKey } from "./api.js";

// config.ts reads DATABASE_URL on import; api.ts needs only its ConfigError
vi.mock("../../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

// A made-up key: the real one is a secret in .env
const KEY = "FakeKey000000001";
const signal = new AbortController().signal;

function errorOf(run: () => unknown): string {
  try {
    run();
  } catch (caught) {
    return String(caught);
  }
  return "";
}

describe("strickerAccessKey", () => {
  it("takes 16 letters and digits and refuses the rest without echoing the value", () => {
    expect(strickerAccessKey(KEY)).toBe(KEY);
    for (const value of ["", "short", `${KEY}0`, "FakeKey00000000&", "FakeKey 00000001"]) {
      const error = errorOf(() => strickerAccessKey(value));
      expect(error).toContain("STRICKER_ACCESS_KEY must be the 16 letters and digits Stricker gave");
      if (value) expect(error).not.toContain(value);
    }
  });
});

describe("fileUrl", () => {
  it("builds the FileService address of a read data set as JSON", () => {
    const url = fileUrl(KEY, "optionals", "DE");
    expect(url.origin + url.pathname).toBe("https://ws.stricker-europe.com/FileService.svc/v1SSL/File");
    expect(Object.fromEntries(url.searchParams)).toEqual({ accessKey: KEY, data: "optionals", lang: "DE", extension: "json" });
  });

  it("has no address for an order or a language that is not two capitals", () => {
    expect(() => fileUrl(KEY, "orders" as never, "EN")).toThrow("orders EN is not a read file");
    expect(() => fileUrl(KEY, "products", "en&data=orders")).toThrow("is not a read file");
  });
});

describe("readFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads an array of records with the answer's date", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response('[{"Sku":"92070-101","Quantity":807}]', {
      status: 200, headers: { date: "Mon, 21 Dec 2026 15:52:05 GMT" },
    }))));
    const file = await readFile("stricker stocks en", fileUrl(KEY, "stocks", "EN"), [KEY], signal);
    expect(file).toEqual({ rows: [{ Sku: "92070-101", Quantity: 807 }], bytes: 36, date: "2026-12-21T15:52:05.000Z" });
  });

  it("turns Stricker's error object of an HTTP 200 into an error, the key scrubbed", async () => {
    const body = JSON.stringify({ ErrorCode: 14, ErrorMessage: `Maximum request per day reached for ${KEY}` });
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(body, { status: 200 }))));
    const error = await readFile("stricker products en", fileUrl(KEY, "products", "EN"), [KEY], signal).catch((caught: unknown) => caught);
    expect(String(error)).toBe("Error: stricker products en: Stricker error 14: Maximum request per day reached for <redacted>");
  });

  it("cuts a long message of Stricker's error", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ErrorCode: 99, ErrorMessage: "x".repeat(5000) }), { status: 200 }))));
    const error = await readFile("stricker products en", fileUrl(KEY, "products", "EN"), [KEY], signal).catch((caught: unknown) => caught);
    expect(String(error).length).toBeLessThan(600);
  });

  it("sends the key to a read file of the FileService only", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const orders = fileUrl(KEY, "products", "EN");
    orders.searchParams.set("data", "orders");
    const elsewhere = new URL(`https://example.com/FileService.svc/v1SSL/File?accessKey=${KEY}&data=products`);
    for (const url of [orders, elsewhere]) {
      await expect(readFile("stricker products en", url, [KEY], signal)).rejects.toThrow("stricker products en: not a Stricker read file");
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses an answer that is neither records nor an error, and one that is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response('{"Count":0}', { status: 200 }))));
    await expect(readFile("stricker stocks en", fileUrl(KEY, "stocks", "EN"), [KEY], signal))
      .rejects.toThrow("stricker stocks en: the answer is not an array of records");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("<html>busy</html>", { status: 200 }))));
    await expect(readFile("stricker stocks en", fileUrl(KEY, "stocks", "EN"), [KEY], signal))
      .rejects.toThrow("stricker stocks en: the answer is not JSON (17 bytes)");
  });

  it("scrubs the key from a failure that quotes the address and names a refusal by its status", async () => {
    const url = fileUrl(KEY, "products", "EN");
    // A TypeError without a cause is not retried (../http.ts), so the test does not wait
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError(`invalid request to ${url.href}`))));
    const error = await readFile("stricker products en", url, [KEY], signal).catch((caught: unknown) => caught);
    expect(String(error)).toContain("stricker products en: invalid request to");
    expect(String(error)).not.toContain(KEY);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Not Found", { status: 404 }))));
    await expect(readFile("stricker products en", url, [KEY], signal)).rejects.toThrow(/^stricker products en: HTTP 404$/);
  });
});
