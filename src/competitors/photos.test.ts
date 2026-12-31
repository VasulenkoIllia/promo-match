import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config.js";
import { downloadImage } from "../embeddings/image.js";
import type { HttpResult, UrlFetch } from "../suppliers/http.js";
import { competitorPhotoFetch, isPhotoPlace, parsePhotoPlaces, vectorPhotoLimit } from "./photos.js";

// config.ts reads DATABASE_URL on import; the photo hosts need only its ConfigError
vi.mock("../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

const CODE = "competitor-a";
const PLACES = parsePhotoPlaces("img.example.com,www.example.de/media/catalog/product/", CODE);

// A PNG as far as its header is read: 2×3 pixels
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([0, 0, 0, 2, 0, 0, 0, 3]),
]);

function answer(status: number, body = Buffer.alloc(0), headers: Record<string, string> = {}): HttpResult {
  return { status, headers, omittedHeaders: [], body, durationMs: 1, attempts: 1, retries: [] };
}

// The service's own refusal
function refusal(status: number, code: string): HttpResult {
  return answer(status, Buffer.from(JSON.stringify({ error: { code, message: "why" } })), { "content-type": "application/json" });
}

describe("parsePhotoPlaces", () => {
  it("reads hosts, with the path of a shop's photos", () => {
    expect(PLACES).toEqual([
      { host: "img.example.com", pathPrefix: "/" },
      { host: "www.example.de", pathPrefix: "/media/catalog/product/" },
    ]);
  });

  it("reads a path with a dollar sign, and takes the photos under it only", () => {
    const places = parsePhotoPlaces("www.example.de/$SHOP/shop/media/", CODE);
    expect(places).toEqual([{ host: "www.example.de", pathPrefix: "/$SHOP/shop/media/" }]);
    expect(isPhotoPlace(new URL("https://www.example.de/$SHOP/shop/media/a.jpg"), places)).toBe(true);
    expect(isPhotoPlace(new URL("https://www.example.de/$SHOP/shop/cart/"), places)).toBe(false);
    // What Docker Compose leaves of it without single quotes (.env.example)
    expect(() => parsePhotoPlaces("www.example.de//shop/media/", CODE)).toThrow("is no photo host");
  });

  it("refuses an empty list", () => {
    expect(() => parsePhotoPlaces(null, CODE)).toThrow(ConfigError);
    expect(() => parsePhotoPlaces(" , ", CODE)).toThrow(`the photo hosts of ${CODE} are not set`);
  });

  it.each([
    "https://img.example.com", "img.example.com:443", "IMG.example.com", "*.example.com", "localhost", "10.0.0.1",
    "www.example.de/media", "www.example.de/media/../", "user@img.example.com", "www.example.de/media//",
  ])("refuses %s", (entry) => {
    expect(() => parsePhotoPlaces(entry, CODE)).toThrow("is no photo host");
  });
});

describe("isPhotoPlace", () => {
  it.each([
    "https://img.example.com/a/b.jpg",
    "https://img.example.com./a.jpg",
    "https://www.example.de/media/catalog/product/x/y.jpg",
  ])("takes %s", (link) => {
    expect(isPhotoPlace(new URL(link), PLACES)).toBe(true);
  });

  it.each([
    "http://img.example.com/a.jpg",
    "https://img.example.com:8443/a.jpg",
    "https://user@img.example.com/a.jpg",
    "https://cdn.example.com/a.jpg",
    "https://www.example.de/checkout/cart/",
    "https://www.example.de/media/catalog/product/../../../customer/account/logout/",
    "https://www.example.de/media/catalog/product/%2e%2e/%2e%2e/%2e%2e/customer/",
    "https://www.example.de/media/catalog/productx/a.jpg",
    "https://www.example.de/media/catalog/product/..%2F..%2Fcustomer/account/",
    "https://www.example.de/media/catalog/product/..%5ccustomer/",
    "https://www.example.de/media/catalog/product/a%2E%2E/b.jpg",
  ])("refuses %s", (link) => {
    expect(isPhotoPlace(new URL(link), PLACES)).toBe(false);
  });
});

describe("competitorPhotoFetch", () => {
  const HOSTS = "img.example.com";
  const KEY = "key-of-the-service";
  const ACCESS = { baseUrl: "https://scraper.example", apiKey: KEY, serviceSource: "shop-a" };
  const LINK = "https://img.example.com/a b/ä.jpg?v=1&w=2";

  // What the embeddings make of a photo the service answers so
  async function downloadWith(result: HttpResult) {
    const fetchUrl = vi.fn<UrlFetch>(() => Promise.resolve(result));
    const download = await downloadImage(LINK, new AbortController().signal, competitorPhotoFetch(CODE, HOSTS, ACCESS, [], fetchUrl));
    return { download, fetchUrl };
  }

  it("asks the service for the photo by its whole address, with the key", async () => {
    const { download, fetchUrl } = await downloadWith(answer(200, PNG, { "content-type": "image/png" }));
    expect(download).toMatchObject({ kind: "ok", bytes: PNG, sha256: createHash("sha256").update(PNG).digest("hex") });
    const [url, options] = fetchUrl.mock.calls[0] ?? [];
    expect(url?.href).toBe("https://scraper.example/v1/photos/shop-a?address="
      + "https%3A%2F%2Fimg.example.com%2Fa%2520b%2F%25C3%25A4.jpg%3Fv%3D1%26w%3D2");
    expect(url?.searchParams.get("address")).toBe(new URL(LINK).href);
    // The service itself asks the site through two addresses; a wait it names is left to the next run
    expect(options).toMatchObject({ method: "GET", headers: { "X-API-Key": KEY }, maxAttempts: 2, maxRetryAfterMs: 10_000 });
  });

  it("marks a photo elsewhere failed, with no request", async () => {
    const fetchUrl = vi.fn<UrlFetch>(() => Promise.resolve(answer(200, PNG, { "content-type": "image/png" })));
    const fetchPhoto = competitorPhotoFetch(CODE, HOSTS, ACCESS, [], fetchUrl);
    const download = await downloadImage("https://elsewhere.example.org/a.jpg", new AbortController().signal, fetchPhoto);
    expect(download).toEqual({ kind: "failed", error: `elsewhere.example.org is not a photo host of ${CODE}` });
    expect(fetchUrl).not.toHaveBeenCalled();
  });

  it.each([
    [404, "photo_not_found"], [422, "photo_unsupported"],
  ])("writes the photo off on HTTP %i %s", async (status, code) => {
    const { download } = await downloadWith(refusal(status, code));
    expect(download).toEqual({ kind: "failed", error: `HTTP ${status} ${code}: why` });
  });

  it.each([
    [503, "photo_unavailable"], [503, "database_unavailable"], [429, "rate_limited"], [401, "unauthorized"], [404, "source_not_found"],
    // Not the photo's fault: our settings and the service name different hosts of the source
    [422, "invalid_request"],
  ])("leaves the photo for the next run on HTTP %i %s", async (status, code) => {
    const { download } = await downloadWith(refusal(status, code));
    expect(download).toEqual({ kind: "deferred", error: `HTTP ${status} ${code}: why` });
  });

  // A proxy while the service restarts, or an address that is not the service's
  it.each([
    ["a 404 without a body", answer(404)],
    ["a 404 page", answer(404, Buffer.from("404 page not found"), { "content-type": "text/plain" })],
    ["a 404 of another JSON", answer(404, Buffer.from('{"detail":"Not Found"}'))],
    ["a 422 whose code is no code", answer(422, Buffer.from('{"error":{"code":"Not a code"}}'))],
    ["a redirect", answer(302)],
    ["a page instead of a photo", answer(200, Buffer.from("<html>"), { "content-type": "text/html" })],
  ])("leaves the photo for the next run on %s", async (_name, result) => {
    expect((await downloadWith(result)).download.kind).toBe("deferred");
  });

  it("gives the key to be scrubbed from the run's messages, and keeps it out of its own", async () => {
    const secrets: string[] = [];
    const refused = competitorPhotoFetch(CODE, HOSTS, ACCESS, secrets, () => Promise.resolve(refusal(401, "unauthorized")));
    expect(secrets).toEqual([KEY]);
    const download = await downloadImage(LINK, new AbortController().signal, refused);
    expect(JSON.stringify(download)).not.toContain(KEY);
  });

  it("stops the competitor without its host list or with a broken address of the service", () => {
    expect(() => competitorPhotoFetch("competitor-b", null, ACCESS, [])).toThrow("the photo hosts of competitor-b are not set");
    expect(() => competitorPhotoFetch(CODE, HOSTS, { ...ACCESS, baseUrl: "http://scraper.example" }, [])).toThrow("https origin");
  });
});

describe("vectorPhotoLimit", () => {
  it("limits every competitor but the first, and no supplier", () => {
    expect(vectorPhotoLimit("competitor-a")).toBeNull();
    for (const code of ["competitor-b", "competitor-c", "competitor-d", "competitor-e", "competitor-f", "competitor-g"]) {
      expect(vectorPhotoLimit(code)).toBe(5);
    }
    expect(vectorPhotoLimit("axpol")).toBeNull();
  });
});
