// A competitor's photos for the vectors and the reduced copies (docs/integrations.md, «Конкуренти», decisions
// 2026-11-30): the collection service neither keeps nor proxies a picture, so the embeddings worker downloads each from
// the competitor's own photo hosts, and the screen shows only our reduced copies. The repository is public, so the hosts
// are a setting of the server (src/competitors/settings.ts): each host, with the path its photos are under when the host
// is the shop itself ("img.example.com,www.example.com/media/"). A link anywhere else fails without a request; the
// shared client follows no redirect, and a name that resolves to a private address is refused (publicHostsOnly).
import { ConfigError } from "../config.js";
import { RefusedLink } from "../embeddings/image.js";
import { request, type UrlFetch } from "../suppliers/http.js";
import { publicHostsOnly } from "../suppliers/public-host.js";
import { type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

// A shop answers its pages and its photos from the same servers: far fewer downloads at once than a supplier's CDN
// takes (24), about 8 photos a second at half a second each
export const COMPETITOR_PHOTO_CONCURRENCY = 4;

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

const publicRequest = publicHostsOnly(request);

// Built when the competitor's run starts, so a host list that does not parse stops that competitor and not the others
export function competitorPhotoFetch(code: CompetitorCode, photoHosts: string | null, fetchUrl: UrlFetch = publicRequest): UrlFetch {
  const places = parsePhotoPlaces(photoHosts, code);
  return (url, options) => {
    if (!isPhotoPlace(url, places)) {
      return Promise.reject(new RefusedLink(`${url.hostname} is not a photo host of ${code}`));
    }
    return fetchUrl(url, options);
  };
}
