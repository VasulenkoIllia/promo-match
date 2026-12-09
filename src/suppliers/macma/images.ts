// The photos Easy Gifts' archive lacks (./archive.ts): the brand's image server keeps every BILDNAME as <name>.jpg
// behind a basic login the client gave on 2026-12-09 (docs/integrations.md, «Macma і Easy Gifts»); all 904 names of the
// 109 models without an archive photo were there that day. The host is fixed here, so a photo's address is the same in
// every copy of the database, and the login goes to this host alone, in a header: never in an address that is saved,
// logged or sent to the browser. Read only.
import { ConfigError } from "../../config.js";
import { request, type HttpResult, type RequestOptions, type UrlFetch } from "../http.js";
import { ENTRY_NAME } from "./archive.js";

const IMAGE_SERVER_ORIGIN = "https://interface.easygifts.de";
const IMAGE_SERVER_PATH = "/images/";
const IMAGE_SERVER_VARIABLE = "EASYGIFTS_IMAGES_URL";
// The server's answer to a wrong login (basic auth); a 403 is about one file
export const LOGIN_REFUSED_STATUS = 401;

export interface ImageServerLogin {
  // The value of the Authorization header; never printed
  authorization: string;
  // The password and the header's encoded part, for a run to scrub from its messages
  secrets: string[];
}

// EASYGIFTS_IMAGES_URL is https://<login>:<password>@interface.easygifts.de/images/; unset turns the server off. The
// error names the variable, never its value: the worker stops on it, the app starts without these photos.
export function imageServerLoginFromEnv(value = process.env[IMAGE_SERVER_VARIABLE]): ImageServerLogin | undefined {
  if (!value) return undefined;
  const refused = new ConfigError(`${IMAGE_SERVER_VARIABLE} must be https://<login>:<password>@interface.easygifts.de/images/, `
    + "with the special characters of the login and the password percent-encoded");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw refused;
  }
  const isImagesPath = url.pathname === IMAGE_SERVER_PATH || `${url.pathname}/` === IMAGE_SERVER_PATH;
  if (url.origin !== IMAGE_SERVER_ORIGIN || !isImagesPath || url.search || url.hash
    || !url.username || !url.password) throw refused;
  let password: string;
  let login: string;
  try {
    password = decodeURIComponent(url.password);
    login = `${decodeURIComponent(url.username)}:${password}`;
  } catch {
    throw refused;
  }
  const encoded = Buffer.from(login).toString("base64");
  return { authorization: `Basic ${encoded}`, secrets: [password, encoded] };
}

export function imageServerPhotoUrl(file: string): string {
  return `${IMAGE_SERVER_ORIGIN}${IMAGE_SERVER_PATH}${file}`;
}

// The file of a photo address on the image server, or null for any other address
export function imageServerFileOf(url: URL): string | null {
  if (url.origin !== IMAGE_SERVER_ORIGIN || url.search || url.hash || url.username || url.password) return null;
  if (!url.pathname.startsWith(IMAGE_SERVER_PATH)) return null;
  const file = url.pathname.slice(IMAGE_SERVER_PATH.length);
  return ENTRY_NAME.test(file) ? file : null;
}

// One file with the login; a name that is not a photo file is refused before any request
export function imageServerRead(login: ImageServerLogin, fetchUrl: UrlFetch = request) {
  return (file: string, options: RequestOptions): Promise<HttpResult> => {
    if (!ENTRY_NAME.test(file)) return Promise.reject(new Error("not a photo file name"));
    return fetchUrl(new URL(imageServerPhotoUrl(file)), {
      ...options, headers: { ...options.headers, Authorization: login.authorization },
    });
  };
}

// The embeddings' fetch for Easy Gifts (src/suppliers/registry.ts, photoFetchFor): a photo of the image server with the
// login, any other address to fetchOther (the archive). After a refused login no request goes for the rest of the run:
// its photos wait for the next one (a thrown error is deferred, src/embeddings/image.ts), and the client's account is
// not met with hundreds of failed logins.
export function imageServerPhotoFetch(login: ImageServerLogin, fetchOther: UrlFetch, fetchUrl: UrlFetch = request): UrlFetch {
  const read = imageServerRead(login, fetchUrl);
  let isLoginRefused = false;
  return async (url, options) => {
    const file = imageServerFileOf(url);
    if (!file) return fetchOther(url, options);
    if (isLoginRefused) throw new Error("the Easy Gifts image server refused the login earlier in this run, no request sent");
    const answer = await read(file, options);
    if (answer.status === LOGIN_REFUSED_STATUS) isLoginRefused = true;
    return answer;
  };
}
