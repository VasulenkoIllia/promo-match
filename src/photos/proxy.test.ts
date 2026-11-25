import { describe, expect, it } from "vitest";
import type { HttpResult } from "../suppliers/http.js";
import type { MakitoSession } from "../suppliers/makito/api.js";
import { createMakitoPhotos, type PhotoAnswer, photoTurns } from "./proxy.js";

const PATH = "15246/15246003000/principal/5246-003-P.jpg";
// The start of a JPEG of 2×1 pixels: SOI, then a start-of-frame marker with its size
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x01, 0x00, 0x02, 0x03]);

function answer(status: number, body = JPEG, headers: Record<string, string> = {}): HttpResult {
  return { status, headers, omittedHeaders: [], body, durationMs: 1, attempts: 1, retries: [] };
}

// A session whose photos answer in turn from the list; the URLs asked for are kept
function fakeSession(answers: (HttpResult | Error)[]) {
  const asked: string[] = [];
  const session = {
    fetchAsset: (url: URL) => {
      asked.push(url.href);
      const next = answers.shift() ?? answer(200);
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
  } as unknown as MakitoSession;
  return { session, asked };
}

// A session whose photos answer when the test ends them, in the order asked
function heldSession() {
  const asked: string[] = [];
  const ends: ((result: HttpResult) => void)[] = [];
  const session = {
    fetchAsset: (url: URL) => {
      asked.push(url.href);
      return new Promise<HttpResult>((resolve) => ends.push(resolve));
    },
  } as unknown as MakitoSession;
  return { session, asked, ends };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("createMakitoPhotos", () => {
  it("reads a photo of the catalogue once, types it by its bytes and keeps it", async () => {
    const { session, asked } = fakeSession([answer(200)]);
    const photos = createMakitoPhotos(session);
    const [first, second] = await Promise.all([photos.read(PATH), photos.read(PATH)]);
    expect(first).toEqual({ kind: "ok", bytes: JPEG, mimeType: "image/jpeg" });
    expect(second).toBe(first);
    expect(await photos.read(PATH)).toBe(first);
    expect(asked).toEqual([`https://apis.makito.es/catalog/assets/${PATH}`]);
  });

  it("never asks for a path outside the photos", async () => {
    const { session, asked } = fakeSession([]);
    const photos = createMakitoPhotos(session);
    for (const path of ["../../orders/x", "15246/..", "15246", "15246/a?b=1"]) {
      expect(await photos.read(path)).toEqual({ kind: "missing" });
    }
    expect(asked).toEqual([]);
  });

  it("tells a missing photo, the request limit and a failure apart, and keeps none of them past their wait", async () => {
    const { session, asked } = fakeSession([
      answer(404), answer(429, JPEG, { "retry-after": "12" }), answer(200, Buffer.from("<html>")), answer(500),
      new Error("login: HTTP 401"),
    ]);
    let nowMs = 0;
    const photos = createMakitoPhotos(session, undefined, () => nowMs);
    expect(await photos.read(PATH)).toEqual({ kind: "missing" });
    nowMs += 10 * 60_000;
    expect(await photos.read(PATH)).toEqual({ kind: "busy", retryAfterSeconds: 12 });
    nowMs += 12_000;
    const notPicture = await photos.read(PATH);
    expect(notPicture.kind === "failed" && notPicture.reason.startsWith("not a JPEG or PNG")).toBe(true);
    expect(await photos.read(PATH)).toEqual({ kind: "failed", reason: "HTTP 500" });
    expect(await photos.read(PATH)).toEqual({ kind: "failed", reason: "login: HTTP 401" });
    expect(asked).toHaveLength(5);
  });

  it("shows a photo too big for the vectors", async () => {
    // A PNG header of 4500×4500, as Makito sends some of its photos
    const big = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(big);
    big.writeUInt32BE(4500, 16);
    big.writeUInt32BE(4500, 20);
    const { session } = fakeSession([answer(200, big)]);
    expect(await createMakitoPhotos(session).read(PATH)).toEqual({ kind: "ok", bytes: big, mimeType: "image/png" });
  });

  it("drops the photo used longest ago past the size limit", async () => {
    const { session, asked } = fakeSession([]);
    const photos = createMakitoPhotos(session, JPEG.length * 2);
    for (const path of ["1/a.jpg", "1/b.jpg", "1/a.jpg", "1/c.jpg", "1/a.jpg", "1/b.jpg"]) await photos.read(path);
    expect(asked.map((url) => url.split("/").at(-1))).toEqual(["a.jpg", "b.jpg", "c.jpg", "b.jpg"]);
  });

  it("does not ask again for a missing photo for 10 minutes", async () => {
    const { session, asked } = fakeSession([answer(410)]);
    let nowMs = 0;
    const photos = createMakitoPhotos(session, undefined, () => nowMs);
    expect(await photos.read(PATH)).toEqual({ kind: "missing" });
    nowMs += 10 * 60_000 - 1;
    expect(await photos.read(PATH)).toEqual({ kind: "missing" });
    expect(asked).toHaveLength(1);
    nowMs += 1;
    expect(await photos.read(PATH)).toMatchObject({ kind: "ok" });
    expect(asked).toHaveLength(2);
  });

  it("after a 429 asks for no photo until its Retry-After has passed, and still gives the kept ones", async () => {
    const { session, asked } = fakeSession([answer(200), answer(429, JPEG, { "retry-after": "12" })]);
    let nowMs = 0;
    const photos = createMakitoPhotos(session, undefined, () => nowMs);
    const kept = await photos.read("1/kept.jpg");
    expect(await photos.read(PATH)).toEqual({ kind: "busy", retryAfterSeconds: 12 });
    nowMs += 11_500;
    expect(await photos.read("1/other.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 1 });
    expect(await photos.read("1/kept.jpg")).toBe(kept);
    expect(asked).toHaveLength(2);
    nowMs += 500;
    expect(await photos.read("1/other.jpg")).toMatchObject({ kind: "ok" });
    expect(asked).toHaveLength(3);
  });

  it("holds the photos for Makito's own Retry-After past 30 s, up to 10 minutes", async () => {
    const { session, asked } = fakeSession([answer(429, JPEG, { "retry-after": "600" })]);
    let nowMs = 0;
    const photos = createMakitoPhotos(session, undefined, () => nowMs);
    expect(await photos.read(PATH)).toEqual({ kind: "busy", retryAfterSeconds: 600 });
    nowMs += 599_000;
    expect(await photos.read("1/other.jpg")).toEqual({ kind: "busy", retryAfterSeconds: 1 });
    nowMs += 1_000;
    expect(await photos.read("1/other.jpg")).toMatchObject({ kind: "ok" });
    expect(asked).toHaveLength(2);
  });

  it("asks for 6 photos at once, the rest in turn, and a 429 answers those still waiting without asking", async () => {
    const { session, asked, ends } = heldSession();
    const photos = createMakitoPhotos(session, undefined, () => 0);
    const reads = Array.from({ length: 9 }, (_, index) => photos.read(`1/${index}.jpg`));
    await flush();
    expect(asked).toHaveLength(6);
    ends[0]?.(answer(200));
    expect(await reads[0]).toMatchObject({ kind: "ok" });
    await flush();
    expect(asked).toHaveLength(7);
    ends[1]?.(answer(429, JPEG, { "retry-after": "5" }));
    expect(await reads[1]).toEqual({ kind: "busy", retryAfterSeconds: 5 });
    expect(await reads[7]).toEqual({ kind: "busy", retryAfterSeconds: 5 });
    expect(await reads[8]).toEqual({ kind: "busy", retryAfterSeconds: 5 });
    expect(asked).toHaveLength(7);
    for (const end of ends.slice(2)) end(answer(200));
    for (const read of reads.slice(2, 7)) expect(await read).toMatchObject({ kind: "ok" });
  });
});

describe("photoTurns", () => {
  it("answers busy to a load that waits past its bound, and keeps the loads at once within theirs", async () => {
    const inTurn = photoTurns(2, 10, 30);
    let active = 0;
    let peak = 0;
    const ends: (() => void)[] = [];
    const work = () => {
      active += 1;
      peak = Math.max(peak, active);
      return new Promise<PhotoAnswer>((resolve) => ends.push(() => {
        active -= 1;
        resolve({ kind: "missing" });
      }));
    };
    const loads = [inTurn(work), inTurn(work), inTurn(work)];
    expect(await loads[2]).toEqual({ kind: "busy", retryAfterSeconds: 1 });
    const next = [inTurn(work), inTurn(work)];
    ends[0]?.();
    await flush();
    ends[1]?.();
    for (let index = 2; index < 4; index += 1) {
      await flush();
      ends[index]?.();
    }
    expect(await Promise.all([loads[0], loads[1], ...next])).toEqual(Array(4).fill({ kind: "missing" }));
    expect(peak).toBe(2);
  });

  it("answers busy past the queue's length", async () => {
    const inTurn = photoTurns(1, 2);
    const held: (() => void)[] = [];
    const work = () => new Promise<{ kind: "missing" }>((resolve) => held.push(() => resolve({ kind: "missing" })));
    const running = [inTurn(work), inTurn(work), inTurn(work)];
    expect(await inTurn(work)).toEqual({ kind: "busy", retryAfterSeconds: 1 });
    for (let index = 0; index < 3; index += 1) {
      await flush();
      held[index]?.();
    }
    expect(await Promise.all(running)).toEqual([{ kind: "missing" }, { kind: "missing" }, { kind: "missing" }]);
  });
});
