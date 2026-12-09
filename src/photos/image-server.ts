// The photos of Easy Gifts' image server through this server (src/photos/routes.ts): the browser has no login and must
// never get one (src/suppliers/macma/images.ts). No cache here, as for the archives (./archive.ts): the browser keeps a
// photo for a day. A refused login or the server's request limit pauses every request for a while: a page of results
// would otherwise send dozens of failed logins at once, which the client's account must not be blocked for.
import { inspectImage, MAX_IMAGE_BYTES } from "../embeddings/image.js";
import { MS_PER_SECOND, request, retryWaitMs, type UrlFetch } from "../suppliers/http.js";
import { ENTRY_NAME } from "../suppliers/macma/archive.js";
import { type ImageServerLogin, imageServerRead, LOGIN_REFUSED_STATUS } from "../suppliers/macma/images.js";
import { type PhotoAnswer, photoTurns, type SupplierPhotos } from "./proxy.js";

// A person waits for it: one attempt
const TIMEOUT_MS = 15_000;
const HTTP_OK = 200;
const MISSING_STATUSES = new Set([404, 410]);
const RATE_LIMITED = 429;
const LOGIN_PAUSE_MS = 5 * 60_000;
const DEFAULT_RETRY_AFTER_MS = 30_000;
const MAX_BUSY_MS = 10 * 60_000;

// path is the file name: 002402_1.jpg
export function createImageServerPhotos(login: ImageServerLogin, fetchUrl: UrlFetch = request,
  now: () => number = Date.now): SupplierPhotos {
  // A page of results asks for dozens at once: a few requests at a time
  const inTurn = photoTurns();
  const read = imageServerRead(login, fetchUrl);
  let pausedUntilMs = 0;

  function pausedAnswer(): PhotoAnswer | undefined {
    const leftMs = pausedUntilMs - now();
    return leftMs > 0 ? { kind: "busy", retryAfterSeconds: Math.max(1, Math.ceil(leftMs / MS_PER_SECOND)) } : undefined;
  }

  async function load(path: string): Promise<PhotoAnswer> {
    // A refusal may have come while this one waited its turn
    const paused = pausedAnswer();
    if (paused) return paused;
    try {
      const answer = await read(path, { method: "GET", timeoutMs: TIMEOUT_MS, maxBytes: MAX_IMAGE_BYTES, maxAttempts: 1 });
      if (MISSING_STATUSES.has(answer.status)) return { kind: "missing" };
      if (answer.status === LOGIN_REFUSED_STATUS) {
        pausedUntilMs = Math.max(pausedUntilMs, now() + LOGIN_PAUSE_MS);
        return { kind: "failed", reason: `HTTP ${answer.status}, login refused: no request for ${LOGIN_PAUSE_MS / MS_PER_SECOND} s` };
      }
      if (answer.status === RATE_LIMITED) {
        const waitMs = retryWaitMs(answer.headers["retry-after"] ?? null, DEFAULT_RETRY_AFTER_MS, MAX_BUSY_MS);
        pausedUntilMs = Math.max(pausedUntilMs, now() + waitMs);
        return { kind: "busy", retryAfterSeconds: Math.max(1, Math.ceil(waitMs / MS_PER_SECOND)) };
      }
      if (answer.status !== HTTP_OK) return { kind: "failed", reason: `HTTP ${answer.status}` };
      // The browser shows a photo of any size; the type comes from the bytes
      const info = inspectImage(answer.body, Number.POSITIVE_INFINITY);
      return typeof info === "string" ? { kind: "failed", reason: info } : { kind: "ok", bytes: answer.body, mimeType: info.mimeType };
    } catch (error) {
      return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
  }

  return {
    read(path) {
      if (!ENTRY_NAME.test(path)) return Promise.resolve({ kind: "missing" });
      return Promise.resolve(pausedAnswer() ?? inTurn(() => load(path)));
    },
  };
}
