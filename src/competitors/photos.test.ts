import { describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config.js";
import { downloadImage, RefusedLink } from "../embeddings/image.js";
import type { HttpResult, UrlFetch } from "../suppliers/http.js";
import { competitorPhotoFetch, hasPhotoHosts, isPhotoPlace, parsePhotoPlaces, vectorPhotoLimit } from "./photos.js";

// config.ts reads DATABASE_URL on import; the photo hosts need only its ConfigError
vi.mock("../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

const VARIABLE = "COMPETITOR_A_PHOTO_HOSTS";
const PLACES = parsePhotoPlaces("img.example.com,www.example.de/media/catalog/product/", VARIABLE);

function answer(): HttpResult {
  return { status: 404, headers: {}, omittedHeaders: [], body: Buffer.alloc(0), durationMs: 1, attempts: 1, retries: [] };
}

describe("parsePhotoPlaces", () => {
  it("reads hosts, with the path of a shop's photos", () => {
    expect(PLACES).toEqual([
      { host: "img.example.com", pathPrefix: "/" },
      { host: "www.example.de", pathPrefix: "/media/catalog/product/" },
    ]);
  });

  it("reads a path with a dollar sign, and takes the photos under it only", () => {
    const places = parsePhotoPlaces("www.example.de/$SHOP/shop/media/", VARIABLE);
    expect(places).toEqual([{ host: "www.example.de", pathPrefix: "/$SHOP/shop/media/" }]);
    expect(isPhotoPlace(new URL("https://www.example.de/$SHOP/shop/media/a.jpg"), places)).toBe(true);
    expect(isPhotoPlace(new URL("https://www.example.de/$SHOP/shop/cart/"), places)).toBe(false);
    // What Docker Compose leaves of it without single quotes (.env.example)
    expect(() => parsePhotoPlaces("www.example.de//shop/media/", VARIABLE)).toThrow("is no photo host");
  });

  it("refuses an empty list", () => {
    expect(() => parsePhotoPlaces(undefined, VARIABLE)).toThrow(ConfigError);
    expect(() => parsePhotoPlaces(" , ", VARIABLE)).toThrow(`${VARIABLE} is not set`);
  });

  it.each([
    "https://img.example.com", "img.example.com:443", "IMG.example.com", "*.example.com", "localhost", "10.0.0.1",
    "www.example.de/media", "www.example.de/media/../", "user@img.example.com", "www.example.de/media//",
  ])("refuses %s", (entry) => {
    expect(() => parsePhotoPlaces(entry, VARIABLE)).toThrow("is no photo host");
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

describe("hasPhotoHosts", () => {
  it("tells a competitor with no hosts set, whose run then leaves its photos for later", () => {
    expect(hasPhotoHosts("competitor-a", {})).toBe(false);
    expect(hasPhotoHosts("competitor-a", { COMPETITOR_A_PHOTO_HOSTS: "  " })).toBe(false);
    expect(hasPhotoHosts("competitor-a", { COMPETITOR_A_PHOTO_HOSTS: "img.example.com" })).toBe(true);
  });
});

describe("competitorPhotoFetch", () => {
  const env = { [VARIABLE]: "img.example.com" };

  it("fetches a photo of the named hosts only", async () => {
    const fetchUrl = vi.fn<UrlFetch>(() => Promise.resolve(answer()));
    const fetchPhoto = competitorPhotoFetch("competitor-a", env, fetchUrl);
    await fetchPhoto(new URL("https://img.example.com/a.jpg"), { method: "GET", timeoutMs: 1, maxBytes: 1 });
    await expect(fetchPhoto(new URL("https://elsewhere.example.org/a.jpg"), { method: "GET", timeoutMs: 1, maxBytes: 1 }))
      .rejects.toBeInstanceOf(RefusedLink);
    expect(fetchUrl).toHaveBeenCalledTimes(1);
  });

  it("stops the competitor without its host list", () => {
    expect(() => competitorPhotoFetch("competitor-b", {})).toThrow("COMPETITOR_B_PHOTO_HOSTS is not set");
  });

  it("marks a photo elsewhere failed, with no request", async () => {
    const fetchUrl = vi.fn<UrlFetch>(() => Promise.resolve(answer()));
    const download = await downloadImage("https://elsewhere.example.org/a.jpg", new AbortController().signal,
      competitorPhotoFetch("competitor-a", env, fetchUrl));
    expect(download).toEqual({ kind: "failed", error: `elsewhere.example.org is not a photo host ${VARIABLE} names` });
    expect(fetchUrl).not.toHaveBeenCalled();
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
