import { describe, expect, it, vi } from "vitest";
import type { HttpResult, RequestOptions } from "../suppliers/http.js";
import { createImageServerPhotos } from "./image-server.js";

// config.ts reads DATABASE_URL on import; the login's module needs only its ConfigError
vi.mock("../config.js", () => ({ ConfigError: class ConfigError extends Error {} }));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 10, 0, 10, 3]);
const LOGIN = { authorization: "Basic dXNlcjpwYXNz", secrets: [] };

function server(status: number, body = Buffer.alloc(0), headers: Record<string, string> = {}) {
  const asked: [string, RequestOptions][] = [];
  const clock = { ms: 0 };
  const fetchUrl = (url: URL, options: RequestOptions): Promise<HttpResult> => {
    asked.push([url.href, options]);
    return Promise.resolve({ status, headers, omittedHeaders: [], body, durationMs: 0, attempts: 1, retries: [] });
  };
  return { photos: createImageServerPhotos(LOGIN, fetchUrl, () => clock.ms), asked, clock };
}

describe("createImageServerPhotos", () => {
  it("reads the file with the login, once, and types it by its bytes", async () => {
    const { photos, asked } = server(200, JPEG);
    expect(await photos.read("002402_1.jpg")).toEqual({ kind: "ok", bytes: JPEG, mimeType: "image/jpeg" });
    expect(asked.map(([href, options]) => [href, options.headers, options.maxAttempts]))
      .toEqual([["https://interface.easygifts.de/images/002402_1.jpg", { Authorization: LOGIN.authorization }, 1]]);
  });

  it("asks nothing for a path that is not a photo file", async () => {
    const { photos, asked } = server(200, JPEG);
    for (const path of ["a/b.jpg", "../orders", "x.php", ""]) expect(await photos.read(path)).toEqual({ kind: "missing" });
    expect(asked).toEqual([]);
  });

  it("answers missing for 404, failed for a refused login or a file that is not a picture", async () => {
    expect(await server(404).photos.read("1.jpg")).toEqual({ kind: "missing" });
    expect(await server(500).photos.read("1.jpg")).toEqual({ kind: "failed", reason: "HTTP 500" });
    // A 403 is about one file: the others are still asked for
    const forbidden = server(403);
    expect(await forbidden.photos.read("1.jpg")).toEqual({ kind: "failed", reason: "HTTP 403" });
    await forbidden.photos.read("2.jpg");
    expect(forbidden.asked).toHaveLength(2);
    expect(await server(200, Buffer.from("<html>")).photos.read("1.jpg")).toMatchObject({ kind: "failed" });
  });

  it("sends no request for 5 minutes after a refused login, so a page of cards is not a row of failed logins", async () => {
    const { photos, asked, clock } = server(401);
    expect(await photos.read("1.jpg")).toEqual({ kind: "failed", reason: "HTTP 401, login refused: no request for 300 s" });
    expect(await photos.read("2.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 300 });
    clock.ms = 299_000;
    expect(await photos.read("3.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 1 });
    expect(asked).toHaveLength(1);
    clock.ms = 300_000;
    await photos.read("4.jpg");
    expect(asked).toHaveLength(2);
  });

  it("keeps to the server's Retry-After after 429", async () => {
    const { photos, asked } = server(429, Buffer.alloc(0), { "retry-after": "12" });
    expect(await photos.read("1.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 12 });
    expect(await photos.read("2.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 12 });
    expect(asked).toHaveLength(1);
  });
});
