import { pause } from "../http.js";
import type { CatalogSnapshot, FetchContext, SupplierAdapter } from "../types.js";
import { describeFile, fileUrl, readFile, type StrickerData, StrickerError, type StrickerFile } from "./api.js";
import { normalizeStricker } from "./normalize.js";

// Stricker asks for 2 s at least between two calls of one method (error 16): every file waits a little longer
const BETWEEN_FILES_MS = 3_000;

async function readOne(accessKey: string, data: StrickerData, language: string, context: FetchContext): Promise<StrickerFile> {
  context.signal.throwIfAborted();
  const label = `stricker ${data} ${language.toLowerCase()}`;
  const file = await readFile(label, fileUrl(accessKey, data, language), context.secrets, context.signal);
  context.log(describeFile(label, file));
  return file;
}

async function readNext(accessKey: string, data: StrickerData, language: string, context: FetchContext): Promise<StrickerFile> {
  await pause(BETWEEN_FILES_MS, context.signal);
  return readOne(accessKey, data, language, context);
}

// Each file is a whole JSON array (no pages), so a catalogue read and parsed without an error is a complete one. Five
// calls a run, each 1 of the 22 a data set may have a day (the stock 1 of 96).
async function fetchCatalog(accessKey: string, context: FetchContext): Promise<CatalogSnapshot> {
  context.secrets.push(accessKey);
  const products = await readOne(accessKey, "products", "EN", context);
  const productsDe = await readNext(accessKey, "products", "DE", context);
  const optionals = await readNext(accessKey, "optionals", "EN", context);
  const optionalsDe = await readNext(accessKey, "optionals", "DE", context);
  const stocks = await readNext(accessKey, "stocks", "EN", context);
  const snapshot = normalizeStricker({
    products: products.rows, productsDe: productsDe.rows, optionals: optionals.rows, optionalsDe: optionalsDe.rows,
    stocks: stocks.rows, stockUpdatedAt: stocks.date,
  });
  // The stock file has no time of its own: without the answer's Date the stock is written without one
  const undated = stocks.date ? [] : ["stricker stocks: the answer has no readable Date, the stock time is unknown"];
  return { ...snapshot, warnings: [...snapshot.warnings, ...undated], isComplete: true };
}

// Whether the key answers: the smallest file, the categories (36 KB), 1 of its 22 a day
async function probe(accessKey: string, context: FetchContext): Promise<void> {
  context.secrets.push(accessKey);
  const file = await readOne(accessKey, "producttypes", "EN", context);
  if (!file.rows.length) throw new StrickerError("stricker producttypes: no categories, the key's files are empty");
  context.log(`stricker producttypes: ${file.rows.length} categories, the key answers`);
}

export function strickerAdapter(accessKey: string): SupplierAdapter {
  return {
    source: { code: "stricker", name: "Stricker", kind: "supplier" },
    fetchCatalog: (context) => fetchCatalog(accessKey, context),
    probe: (context) => probe(accessKey, context),
  };
}
