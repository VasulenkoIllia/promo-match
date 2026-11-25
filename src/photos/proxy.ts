// Photos a supplier gives only with its token (Makito, docs/integrations.md, «Makito API B2B»), passed on to the
// signed-in screen by the server: the browser has no token and must never get one. A cache in memory spares the
// supplier's request limit, which its photos share with its feeds (x-ratelimit-remaining, about 100).
import { type ImageMimeType, inspectImage, MAX_IMAGE_BYTES } from "../embeddings/image.js";
import { retryWaitMs, MS_PER_SECOND } from "../suppliers/http.js";
import { assetUrl, isAssetPath, type MakitoSession } from "../suppliers/makito/api.js";

// A person waits for it: one attempt, no wait for a retry
const TIMEOUT_MS = 15_000;
// About 70 photos of 0.9 MB (1080×1080, 2026-11-04), a few result pages
const CACHE_MAX_BYTES = 64 * 1_048_576;
const DEFAULT_RETRY_AFTER_MS = 30_000;
// Makito's own Retry-After holds the photos, up to this; past it one request asks again
const MAX_BUSY_MS = 10 * 60_000;
// Requests to one supplier's photos at once; the rest wait their turn, up to a queue this long, past it they are busy.
// Makito's photos share its request limit with the feeds and the embeddings (about 100), and a page of results asks for
// dozens at once.
const MAX_LOADS_AT_ONCE = 6;
const MAX_LOADS_WAITING = 200;
// A load not started in this long is busy: the page that asked has likely moved on
const MAX_TURN_WAIT_MS = 10_000;
const BUSY_RETRY_SECONDS = 1;
// A path Makito has no photo at is not asked again for this long, nor more of them kept than this
const MISSING_TTL_MS = 10 * 60_000;
const MAX_MISSING_PATHS = 5_000;
const HTTP_OK = 200;
const MISSING_STATUSES = new Set([404, 410]);
const RATE_LIMITED = 429;

export type PhotoAnswer =
  | { kind: "ok"; bytes: Buffer; mimeType: ImageMimeType }
  // Not a photo of the catalogue, or the supplier has none at that path
  | { kind: "missing" }
  // The supplier's request limit is reached
  | { kind: "busy"; retryAfterSeconds: number }
  // Anything else; the reason is for the log and holds no token
  | { kind: "failed"; reason: string };

export interface SupplierPhotos {
  read(path: string): Promise<PhotoAnswer>;
}

type Cached = Extract<PhotoAnswer, { kind: "ok" }>;

// Runs one supplier's loads maxAtOnce at a time, in the order they came; past maxWaiting in the queue, or after
// maxWaitMs in it, a load is busy. A load that ends hands its turn to the first waiting, so none slips in between.
export function photoTurns(maxAtOnce = MAX_LOADS_AT_ONCE, maxWaiting = MAX_LOADS_WAITING, maxWaitMs = MAX_TURN_WAIT_MS) {
  const busy: PhotoAnswer = { kind: "busy", retryAfterSeconds: BUSY_RETRY_SECONDS };
  let running = 0;
  const waiting: (() => void)[] = [];

  function turnIn(): Promise<boolean> {
    return new Promise((resolve) => {
      const start = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        const index = waiting.indexOf(start);
        if (index >= 0) waiting.splice(index, 1);
        resolve(false);
      }, maxWaitMs);
      timer.unref();
      waiting.push(start);
    });
  }

  return async (work: () => Promise<PhotoAnswer>): Promise<PhotoAnswer> => {
    if (running < maxAtOnce) running += 1;
    else if (waiting.length >= maxWaiting || !await turnIn()) return busy;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

// path is what follows /catalog/assets/ in the photo's address; the host is Makito's, fixed in its client. After a 429
// no request goes until its Retry-After has passed: the screen gets busy at once.
export function createMakitoPhotos(session: MakitoSession, cacheMaxBytes = CACHE_MAX_BYTES,
  now: () => number = Date.now): SupplierPhotos {
  // Map keeps insertion order: the first entry is the one used longest ago
  const cache = new Map<string, Cached>();
  let cachedBytes = 0;
  const loading = new Map<string, Promise<PhotoAnswer>>();
  // path → when it was found missing, oldest first
  const missing = new Map<string, number>();
  let busyUntilMs = 0;
  const inTurn = photoTurns();

  function isKnownMissing(path: string): boolean {
    const foundMs = missing.get(path);
    if (foundMs === undefined) return false;
    if (now() - foundMs < MISSING_TTL_MS) return true;
    missing.delete(path);
    return false;
  }

  function rememberMissing(path: string): void {
    missing.delete(path);
    missing.set(path, now());
    for (const [oldest] of missing) {
      if (missing.size <= MAX_MISSING_PATHS) break;
      missing.delete(oldest);
    }
  }

  function busyAnswer(): PhotoAnswer | undefined {
    const leftMs = busyUntilMs - now();
    return leftMs > 0 ? { kind: "busy", retryAfterSeconds: Math.max(1, Math.ceil(leftMs / MS_PER_SECOND)) } : undefined;
  }

  function remember(path: string, photo: Cached): void {
    if (photo.bytes.length > cacheMaxBytes) return;
    cache.set(path, photo);
    cachedBytes += photo.bytes.length;
    for (const [oldest, old] of cache) {
      if (cachedBytes <= cacheMaxBytes) break;
      cache.delete(oldest);
      cachedBytes -= old.bytes.length;
    }
  }

  async function load(path: string): Promise<PhotoAnswer> {
    // A 429 may have come while this one waited its turn
    const busy = busyAnswer();
    if (busy) return busy;
    let answer;
    try {
      answer = await session.fetchAsset(assetUrl(path), {
        method: "GET", timeoutMs: TIMEOUT_MS, maxBytes: MAX_IMAGE_BYTES, maxAttempts: 1,
      });
    } catch (error) {
      return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
    if (MISSING_STATUSES.has(answer.status)) {
      rememberMissing(path);
      return { kind: "missing" };
    }
    if (answer.status === RATE_LIMITED) {
      const waitMs = retryWaitMs(answer.headers["retry-after"] ?? null, DEFAULT_RETRY_AFTER_MS, MAX_BUSY_MS);
      busyUntilMs = Math.max(busyUntilMs, now() + waitMs);
      return { kind: "busy", retryAfterSeconds: Math.max(1, Math.ceil(waitMs / MS_PER_SECOND)) };
    }
    if (answer.status !== HTTP_OK) return { kind: "failed", reason: `HTTP ${answer.status}` };
    // Makito sends application/octet-stream: the type comes from the bytes, and anything but a picture is refused;
    // the browser shows a photo of any size, some are 4500×4500
    const info = inspectImage(answer.body, Number.POSITIVE_INFINITY);
    if (typeof info === "string") return { kind: "failed", reason: info };
    const photo: Cached = { kind: "ok", bytes: answer.body, mimeType: info.mimeType };
    remember(path, photo);
    return photo;
  }

  return {
    read(path) {
      if (!isAssetPath(path) || isKnownMissing(path)) return Promise.resolve({ kind: "missing" });
      const cached = cache.get(path);
      if (cached) {
        cache.delete(path);
        cache.set(path, cached);
        return Promise.resolve(cached);
      }
      const busy = busyAnswer();
      if (busy) return Promise.resolve(busy);
      // A page asks for the same photo as a card and as a thumbnail at once: one request for both
      let pending = loading.get(path);
      if (!pending) {
        pending = inTurn(() => load(path)).finally(() => loading.delete(path));
        loading.set(path, pending);
      }
      return pending;
    },
  };
}
