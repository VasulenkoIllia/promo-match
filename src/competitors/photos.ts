// A competitor's photos for the vectors and the reduced copies (docs/integrations.md, «Конкуренти», decisions 2026-11-30
// and 2026-12-31): the embeddings worker asks the collection service for each, as the import does for everything else of
// a competitor, and the service loads it from the site; the screen shows only our reduced copies. The service keeps no
// photo, so every request is one more to the site. The repository is public, so the hosts of the photos are a setting of
// the server (src/competitors/settings.ts): each host, with the path its photos are under when the host is the shop
// itself ("img.example.com,www.example.com/media/"). A link anywhere else fails without a request.
import { ConfigError } from "../config.js";
import { LostPhoto, RefusedLink } from "../embeddings/image.js";
import { type HttpResult, MS_PER_SECOND, request, type UrlFetch } from "../suppliers/http.js";
import { isRecord } from "../suppliers/normalize.js";
import type { ScraperAccess } from "./adapter.js";
import { isText, scraperBase } from "./scraper-api.js";
import { type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

// The service loads up to 5 photos of a site at once and about 3 a second (2026-12-31): more at once would only queue
export const COMPETITOR_PHOTO_CONCURRENCY = 4;

// One more try after a timeout, a cut connection or a proxy's error: two answers of up to 25 s keep a page of photos
// within the lease (src/embeddings/lease.ts)
const PHOTO_ATTEMPTS = 2;
// The service has asked the site through two addresses before it says 503 with Retry-After 30, and will not ask for a
// refused photo again within the hour: waiting would hold a download for nothing, 12 hours on 5 thousand refused photos.
// Only a throttle's second or two is waited for.
const MAX_RETRY_AFTER_MS = 10 * MS_PER_SECOND;
const HTTP_OK = 200;
// The only answers that say something of the photo: the site has none, or the file is no image or too large. Told by the
// service's code, never by the status: a wrong source name, and a proxy while the service restarts, answer 404 too, and
// would write off every photo. invalid_request is not one of them: the address has passed our own check of the hosts, so
// it means that the service and our settings name different ones (none of 607 thousand addresses on 2026-12-31).
const FINAL_CODES = new Set(["photo_not_found", "photo_unsupported"]);
const ERROR_CODE = /^[a-z0-9_]{1,64}$/;
const MAX_REASON_CHARS = 200;

// The most photos of a product that get a vector and a reduced copy (decision 2026-12-28): the search reads 3 of a
// product, and all the photos of the new sites together are more than the database's memory holds. null: every photo, as
// competitor-a's have since before the limit. The other photos keep their links only.
const VECTOR_PHOTOS_PER_PRODUCT = 5;

export function vectorPhotoLimit(code: string): number | null {
  return isCompetitorCode(code) && code !== "competitor-a" ? VECTOR_PHOTOS_PER_PRODUCT : null;
}

// Labels of lower-case letters, digits and hyphens with a dot between them; no scheme, port, user or wildcard
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST = new RegExp(`^(?:${LABEL}\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`);
// From a slash to a slash, plain segments only; a shop may keep its photos under a segment with a dollar sign ("/$SHOP/")
const PATH = /^\/(?:[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*\/)*$/;

export interface PhotoPlace {
  host: string;
  // "/" for a host of pictures only
  pathPrefix: string;
}

// The places of a competitor's photos as its settings name them; a wrong one is refused before it is saved, and stops
// that competitor's run before a download
export function parsePhotoPlaces(value: string | null, code: CompetitorCode): PhotoPlace[] {
  const entries = (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!entries.length) throw new ConfigError(`the photo hosts of ${code} are not set: set them with competitors:settings`);
  return entries.map((entry) => {
    const slash = entry.indexOf("/");
    const host = slash < 0 ? entry : entry.slice(0, slash);
    const pathPrefix = slash < 0 ? "/" : entry.slice(slash);
    if (!HOST.test(host) || !PATH.test(pathPrefix)) {
      throw new ConfigError(`${code}: "${entry}" is no photo host: a name like img.example.com in lower case, with no`
        + " scheme, port or wildcard, and a path from a slash to a slash at most");
    }
    return { host, pathPrefix };
  });
}

// An encoded slash, backslash or dot a server may decode into a path of its own after the prefix was checked
const ENCODED_PATH_PART = /%(?:2f|5c|2e)/i;

// The URL parser has already resolved dot segments (encoded ones too), so the prefix is the real path's
export function isPhotoPlace(url: URL, places: PhotoPlace[]): boolean {
  const host = url.hostname.replace(/\.$/, "");
  return url.protocol === "https:" && !url.port && !url.username && !url.password && !ENCODED_PATH_PART.test(url.pathname)
    && places.some((place) => place.host === host && url.pathname.startsWith(place.pathPrefix));
}

// The service's own error ({ error: { code, message } }), or null for a body that is not of it
function serviceError(body: Buffer): { code: string; message: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
  const error = isRecord(value) ? value.error : undefined;
  if (!isRecord(error) || !isText(error.code) || !ERROR_CODE.test(error.code)) return null;
  return { code: error.code, message: isText(error.message) ? error.message.slice(0, MAX_REASON_CHARS) : "" };
}

// The photo, or the error that says what becomes of it (src/embeddings/image.ts): lost for good, or not to be had now
function photoOf(answer: HttpResult): HttpResult {
  if (answer.status === HTTP_OK) {
    const type = answer.headers["content-type"] ?? "no content type";
    if (type.startsWith("image/")) return answer;
    throw new Error(`the collection service gave ${type}, not a photo`);
  }
  const error = serviceError(answer.body);
  if (!error) throw new Error(`HTTP ${answer.status}, not an answer of the collection service`);
  const reason = `HTTP ${answer.status} ${error.code}: ${error.message}`;
  throw FINAL_CODES.has(error.code) ? new LostPhoto(reason) : new Error(reason);
}

// Built when the competitor's run starts, so a host list or an address of the service that does not parse stops that
// competitor and not the others. The key goes to the service alone and is scrubbed from every message of the run.
export function competitorPhotoFetch(code: CompetitorCode, photoHosts: string | null, access: ScraperAccess, secrets: string[],
  fetchUrl: UrlFetch = request): UrlFetch {
  const places = parsePhotoPlaces(photoHosts, code);
  const base = scraperBase(access.baseUrl);
  secrets.push(access.apiKey);
  return async (url, options) => {
    if (!isPhotoPlace(url, places)) throw new RefusedLink(`${url.hostname} is not a photo host of ${code}`);
    return photoOf(await fetchUrl(new URL(`/v1/photos/${access.serviceSource}?address=${encodeURIComponent(url.href)}`, base), {
      ...options, headers: { ...options.headers, "X-API-Key": access.apiKey }, maxAttempts: PHOTO_ATTEMPTS,
      maxRetryAfterMs: MAX_RETRY_AFTER_MS,
    }));
  };
}
