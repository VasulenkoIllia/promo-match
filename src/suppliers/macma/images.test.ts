import { describe, expect, it, vi } from "vitest";
import type { HttpResult, RequestOptions } from "../http.js";
import {
  imageServerFileOf, imageServerLoginFromEnv, imageServerPhotoFetch, imageServerPhotoUrl, type ImageServerLogin,
} from "./images.js";

// config.ts reads DATABASE_URL on import; images.ts needs only its ConfigError
vi.mock("../../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

const OPTIONS: RequestOptions = { method: "GET", timeoutMs: 1_000, maxBytes: 1_000 };
const answer = (status: number): HttpResult => ({ status, headers: {}, omittedHeaders: [], body: Buffer.alloc(0), durationMs: 0, attempts: 1, retries: [] });

describe("imageServerLoginFromEnv", () => {
  it("turns the address with the login into a header, and gives the parts to scrub", () => {
    const login = imageServerLoginFromEnv("https://user:p%40ss@interface.easygifts.de/images/");
    const encoded = Buffer.from("user:p@ss").toString("base64");
    expect(login).toEqual({ authorization: `Basic ${encoded}`, secrets: ["p@ss", encoded] });
    expect(imageServerLoginFromEnv("https://user:p%40ss@interface.easygifts.de/images")).toEqual(login);
  });

  it("is off without the variable", () => {
    expect(imageServerLoginFromEnv("")).toBeUndefined();
  });

  it("refuses another host, plain http, another path or no password, without echoing the value", () => {
    for (const value of [
      "https://user:secret@evil.example/images/", "http://user:secret@interface.easygifts.de/images/",
      "https://user:secret@interface.easygifts.de/other/", "https://user@interface.easygifts.de/images/",
      "https://user:secret@interface.easygifts.de/images/?x=1", "not a url secret",
    ]) {
      expect(() => imageServerLoginFromEnv(value)).toThrow("EASYGIFTS_IMAGES_URL must be");
      expect(() => imageServerLoginFromEnv(value)).not.toThrow(/secret/);
    }
  });
});

describe("imageServerFileOf", () => {
  it("takes a photo file of the image server only", () => {
    expect(imageServerFileOf(new URL(imageServerPhotoUrl("002402_1.jpg")))).toBe("002402_1.jpg");
    for (const link of [
      "https://interface.easygifts.de/images/a/b.jpg", "https://interface.easygifts.de/images/../orders.jpg",
      "https://interface.easygifts.de/images/x.jpg?y=1", "https://user:p@interface.easygifts.de/images/x.jpg",
      "https://interface.easygifts.de/images/x.php", "https://data.promotray.de/images/x.jpg",
    ]) expect(imageServerFileOf(new URL(link))).toBeNull();
  });
});

describe("imageServerPhotoFetch", () => {
  const login: ImageServerLogin = { authorization: "Basic dXNlcjpwYXNz", secrets: [] };

  it("sends no request after a refused login for the rest of the run, so the photos wait for the next one", async () => {
    let calls = 0;
    const fetchUrl = () => {
      calls += 1;
      return Promise.resolve(answer(401));
    };
    const fetchPhoto = imageServerPhotoFetch(login, () => Promise.resolve(answer(404)), fetchUrl);
    expect((await fetchPhoto(new URL(imageServerPhotoUrl("1.jpg")), OPTIONS)).status).toBe(401);
    await expect(fetchPhoto(new URL(imageServerPhotoUrl("2.jpg")), OPTIONS)).rejects.toThrow("refused the login");
    expect(calls).toBe(1);
  });

  it("adds the login to the image server's photos alone, and leaves any other address to the archive", async () => {
    const seen: [string, Record<string, string> | undefined][] = [];
    const fetchUrl = (url: URL, options: RequestOptions) => {
      seen.push([url.href, options.headers]);
      return Promise.resolve(answer(200));
    };
    const archive = (url: URL) => {
      seen.push([url.href, undefined]);
      return Promise.resolve(answer(404));
    };
    const fetchPhoto = imageServerPhotoFetch(login, archive, fetchUrl);
    expect((await fetchPhoto(new URL("https://interface.easygifts.de/images/002402.jpg"), OPTIONS)).status).toBe(200);
    expect((await fetchPhoto(new URL("https://data.promotray.de/database_easy/jpg_database_easygifts.zip/1.jpg"), OPTIONS)).status).toBe(404);
    expect(seen).toEqual([
      ["https://interface.easygifts.de/images/002402.jpg", { Authorization: login.authorization }],
      ["https://data.promotray.de/database_easy/jpg_database_easygifts.zip/1.jpg", undefined],
    ]);
  });
});
