// The Stricker Webservice (docs/integrations.md, «Stricker Webservice»): the catalogue as files of its FileService, one
// JSON array per data set and language, with the client's access key in the query. A file needs no session, so none of
// the three sessions a key may hold is taken from another system of the client. Read only: only the data sets in
// READ_DATA have an address here; orders, mockups and artwork have none. The key is a secret: it goes to the run's
// secrets, is scrubbed from every message, and an address with it is never logged.
import { ConfigError } from "../../config.js";
import { HttpError, request } from "../http.js";
import { cleanText, isRecord } from "../normalize.js";
import { scrub } from "../secrets.js";

const FILE_URL = "https://ws.stricker-europe.com/FileService.svc/v1SSL/File";
const READ_DATA = ["products", "optionals", "stocks", "producttypes"] as const;
export type StrickerData = (typeof READ_DATA)[number];
export const ACCESS_KEY_VARIABLE = "STRICKER_ACCESS_KEY";
// 16 characters, as the guide says; letters and digits only, so nothing in it can change the address
const ACCESS_KEY = /^[A-Za-z0-9]{16}$/;
const LANGUAGE = /^[A-Z]{2}$/;

const BYTES_PER_MB = 1_048_576;
// 44 MB the optionals of 2026-12-21 (7 MB gzip on the wire, fetch unpacks it), products 6, stock 3
const MAX_BYTES = 200 * BYTES_PER_MB;
const TIMEOUT_MS = 180_000;
// Each attempt counts towards the key's daily limit of a data set (22, stock 96), which local runs share with the
// server's: one retry only
const MAX_ATTEMPTS = 2;
const HTTP_OK = 200;
// Stricker's message as it comes, cut: a proxy's page or a huge object would otherwise fill the log
const MAX_MESSAGE_CHARS = 500;

export class StrickerError extends Error {}

// The key from its variable; the message never quotes the value
export function strickerAccessKey(value: string): string {
  if (!ACCESS_KEY.test(value)) throw new ConfigError(`${ACCESS_KEY_VARIABLE} must be the 16 letters and digits Stricker gave`);
  return value;
}

export function fileUrl(accessKey: string, data: StrickerData, language: string): URL {
  if (!READ_DATA.includes(data) || !LANGUAGE.test(language)) throw new StrickerError(`${data} ${language} is not a read file`);
  const url = new URL(FILE_URL);
  url.search = new URLSearchParams({ accessKey, data, lang: language, extension: "json" }).toString();
  return url;
}

export interface StrickerFile {
  rows: unknown[];
  bytes: number;
  // The answer's Date header: the files have no Last-Modified, so this is when the data was read
  date: string | null;
}

// An error comes as HTTP 200 with an object of ErrorCode and ErrorMessage instead of the array (14: the daily limit,
// 16: too soon after the last call of the method)
function rowsOf(label: string, json: unknown, secrets: readonly string[]): unknown[] {
  if (Array.isArray(json)) return json;
  const answer = isRecord(json) ? json : {};
  const code = cleanText(answer.ErrorCode ?? answer.errorCode);
  const message = cleanText(answer.ErrorMessage ?? answer.errorMessage);
  if (code === null && message === null) throw new StrickerError(`${label}: the answer is not an array of records`);
  const text = `${label}: Stricker error ${code ?? "without a code"}: ${(message ?? "").slice(0, MAX_MESSAGE_CHARS)}`;
  throw new StrickerError(scrub(text, secrets));
}

// Only an address fileUrl built goes out with the key
function isReadFile(url: URL): boolean {
  const data = url.searchParams.get("data");
  return `${url.origin}${url.pathname}` === FILE_URL && READ_DATA.some((each) => each === data);
}

function afterRetries(retries: string[]): string {
  return retries.length ? ` (after ${retries.join(", ")})` : "";
}

// label: what the errors call the file ("stricker products en"); secrets: the key, scrubbed from every message
export async function readFile(label: string, url: URL, secrets: readonly string[], signal: AbortSignal): Promise<StrickerFile> {
  if (!isReadFile(url)) throw new StrickerError(`${label}: not a Stricker read file`);
  let answer;
  try {
    answer = await request(url, {
      method: "GET", headers: { Accept: "application/json" }, timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES,
      maxAttempts: MAX_ATTEMPTS, signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const retries = error instanceof HttpError ? afterRetries(error.retries) : "";
    const message = error instanceof Error ? error.message : String(error);
    throw new StrickerError(scrub(`${label}: ${message}${retries}`, secrets));
  }
  if (answer.status !== HTTP_OK) throw new StrickerError(`${label}: HTTP ${answer.status}${afterRetries(answer.retries)}`);
  let json: unknown;
  try {
    json = JSON.parse(answer.body.toString("utf8"));
  } catch {
    throw new StrickerError(`${label}: the answer is not JSON (${answer.body.length} bytes)`);
  }
  const date = answer.headers.date ? new Date(answer.headers.date) : null;
  return {
    rows: rowsOf(label, json, secrets), bytes: answer.body.length,
    date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
  };
}

export function describeFile(label: string, file: StrickerFile): string {
  return `${label}: ${(file.bytes / BYTES_PER_MB).toFixed(1)} MB, ${file.rows.length} records`;
}
