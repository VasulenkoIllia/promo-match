// What the competitors' records share in the shared model (docs/integrations.md, «Конкуренти»): German texts as the site
// writes them, the category path from the breadcrumbs, photos as links only, the competitor's price as a catalogue
// price. Pure: the import and the tests build the same rows.
import { Checks, compareCodes } from "../suppliers/checks.js";
import { cleanText, parseAmount, parseGrams, parseUrl } from "../suppliers/normalize.js";
import type { ModelInput, NormalizedCatalog, PhotoInput, PriceInput, RawInput } from "../suppliers/types.js";
import type { ScrapedItem } from "./scraper-api.js";
import { type PrefixedCompetitor, supplierRef } from "./supplier-codes.js";

// The sites are German and the service keeps their words
export const LANGUAGE = "de";
const CURRENCY_CODE = /^[A-Z]{3}$/;
// "14 grams", "17 g", "0,016 kg", "ca. 25 g" (about: 586 of competitor-b's, 2026-11-30)
const WEIGHT = /^(?:ca\.\s*)?([\d.,]+)\s*(g|gramm|grams|kg)$/i;
const KILOGRAM_PLACES = 3;

export type Row = Record<string, unknown>;

// Fields the service always gives, null or empty where the site has nothing: one that is missing was renamed, and would
// read as a product without it (competitor-f and competitor-g)
export function countMissing(row: Row, fields: string[], label: string, checks: Checks, example: string): void {
  for (const field of fields) if (row[field] === undefined) checks.add(`${label} without the field ${field}`, example);
}

// name -> value of a site's property table, the first of a repeated name
export function propertiesOf(data: Row, checks: Checks, example: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const property of checks.records(data.properties, "properties", example)) {
    const name = cleanText(property.name);
    const value = cleanText(property.value);
    if (name && value && !properties.has(name)) properties.set(name, value);
  }
  return properties;
}

export function weightGrams(text: string | undefined, checks: Checks, example: string): string | null {
  if (text === undefined) return null;
  const match = WEIGHT.exec(text);
  const grams = match ? parseGrams(match[1], match[2]?.toLowerCase() === "kg" ? KILOGRAM_PLACES : 0) : null;
  if (grams === null) checks.add("unreadable weights", example);
  return grams;
}

// The breadcrumbs' names, the widest first
export function categoryPath(data: Row, checks: Checks, example: string): Record<string, string[]> {
  const path = checks.records(data.categories, "categories", example).flatMap((category) => cleanText(category.name) ?? []);
  if (!path.length) checks.add("products without a category", example);
  return path.length ? { [LANGUAGE]: path } : {};
}

// The site's photos of the product, shown by the variants given (the one the page opens with)
export function photosOf(data: Row, skus: string[], checks: Checks, example: string): PhotoInput[] {
  const images = Array.isArray(data.images) ? data.images : [];
  const urls = [...new Set(images.map(parseUrl).filter((url) => url !== null))];
  if (urls.length < images.length) checks.add("photo links that are not https or repeat", example);
  return urls.map((url, position) => ({
    url, urlLarge: null, kind: null, position, variantLinks: skus.map((sku) => ({ sku, position })),
  }));
}

export function currencyOf(data: Row, checks: Checks, example: string): string | null {
  const currency = cleanText(data.currency);
  if (currency && CURRENCY_CODE.test(currency)) return currency;
  checks.add("products without an ISO currency", example);
  return null;
}

// The competitor's selling price, kind catalog: what a buyer is asked on the site, not a purchase price
export function catalogPrice(amount: unknown, currency: string, minQuantity: number, isPrimary: boolean, checks: Checks,
  example: string): PriceInput | null {
  const decimal = checks.read("prices", amount, parseAmount, example);
  return decimal === null ? null
    : { kind: "catalog", currency, minQuantity, amount: decimal, isPrimary, validUntil: null };
}

// The supplier the page names, for the matching (src/competitors/match.ts); a prefix of a supplier we do not
// import is counted with its examples
export function supplierAttributes(competitor: PrefixedCompetitor, sku: string | null, checks: Checks, example: string): Row {
  if (!sku) {
    checks.add("products without a supplier's code", example);
    return {};
  }
  const ref = supplierRef(competitor, sku);
  if (!ref) checks.add("supplier's codes without a prefix", sku);
  // One line for all: competitor-a alone names about a hundred suppliers we do not import (2026-11-30)
  else if (!ref.source) checks.add("supplier's codes of suppliers we do not import", sku);
  return { supplierSku: sku, ...(ref?.source ? { supplierRef: { source: ref.source, code: ref.code } } : {}) };
}

// The page's link and the record as the service gives it, for the raw records. As bytes: the parsed records of a feed
// of 243 MB hold some 290 MB of the heap to the last write, and the worker's heap ends at about 1 GB
export function rawOf(item: ScrapedItem): RawInput {
  return {
    feed: "items", externalId: item.externalId, payload: Buffer.from(JSON.stringify({ url: item.url, data: item.data })),
  };
}

// The fields of a model every competitor fills the same way
export function modelBase(item: ScrapedItem, data: Row, checks: Checks): Pick<ModelInput,
  "code" | "externalId" | "description" | "category" | "categoryCode" | "countryOfOrigin" | "printTechniques"> {
  const description = cleanText(data.description);
  return {
    code: item.externalId,
    externalId: null,
    description: description ? { [LANGUAGE]: description } : {},
    category: categoryPath(data, checks, item.externalId),
    categoryCode: null,
    // The sites name the country in German words, not a code; it stays in the properties
    countryOfOrigin: null,
    // On the shared list once the sites' German names are mapped (stage 8b)
    printTechniques: [],
  };
}

// The code of competitor-d's and competitor-g's models is the shop's number, and a code is one model's in a source: of a
// page made again, whose old record is live until the service's next whole run, the one with the first number keeps it
function withOwnCodes(models: ModelInput[], checks: Checks): ModelInput[] {
  const idOf = (model: ModelInput): string => model.externalId ?? model.code;
  const owners = new Map<string, string>();
  for (const model of models.toSorted((left, right) => compareCodes(idOf(left), idOf(right)))) {
    if (!owners.has(model.code)) owners.set(model.code, idOf(model));
  }
  return models.map((model) => {
    if (owners.get(model.code) === idOf(model)) return model;
    const code = `${model.code}#${idOf(model)}`;
    checks.add("pages with another page's number, kept with the service's number", code);
    return { ...model, code };
  });
}

// Two pages of a site may open with one article (competitor-b's configurator page and the plain page of one choice in it,
// 2026-12-28), and a SKU is one variant's in a source. The page with the first number keeps the article, so every run
// gives the same answer whatever the order of the feed; another page writes its own number after it.
function withOwnSkus(models: ModelInput[], checks: Checks): ModelInput[] {
  const owners = new Map<string, string>();
  for (const { code, variants } of models.toSorted((left, right) => compareCodes(left.code, right.code))) {
    for (const { sku } of variants) if (!owners.has(sku)) owners.set(sku, code);
  }
  return models.map((model) => {
    const taken = new Set(model.variants.map((variant) => variant.sku).filter((sku) => owners.get(sku) !== model.code));
    if (!taken.size) return model;
    const ownSku = (sku: string) => (taken.has(sku) ? `${sku}#${model.code}` : sku);
    for (const sku of taken) checks.add("articles of another page too, kept with the page's number", ownSku(sku));
    return {
      ...model,
      variants: model.variants.map((variant) => ({ ...variant, sku: ownSku(variant.sku) })),
      photos: model.photos.map((photo) => ({
        ...photo, variantLinks: photo.variantLinks.map((link) => ({ ...link, sku: ownSku(link.sku) })),
      })),
    };
  });
}

// The records still on the site; a record the service no longer finds (missing_since) is left out, so a complete import
// marks its model inactive
export function normalizeItems(items: ScrapedItem[], modelOf: (item: ScrapedItem, checks: Checks) => ModelInput | null):
  NormalizedCatalog {
  const checks = new Checks();
  const live = items.filter((item) => {
    if (item.missingSince !== null) checks.add("records the service no longer finds", item.externalId);
    return item.missingSince === null;
  });
  return {
    models: withOwnSkus(withOwnCodes(live.flatMap((item) => modelOf(item, checks) ?? []), checks), checks),
    techniques: [],
    raw: live.map(rawOf),
    fetched: { items: items.length },
    checks: checks.counts,
    examples: checks.examples,
    warnings: [],
  };
}

// The site's own link of the page, shown to a person and never fetched here, and when the service last saw the page: the
// screen shows the competitor's price as of then (decision 2026-11-30)
export function pageAttributes(item: ScrapedItem, checks: Checks): { pageUrl: string | null; seenAt: string | null } {
  const url = parseUrl(item.url);
  const parsed = url === null ? null : new URL(url);
  // A link with a user name in it ("https://shop@elsewhere") would show one host and open another
  const pageUrl = parsed && !parsed.username && !parsed.password ? url : null;
  if (pageUrl === null) checks.add("products without an https page link", item.externalId);
  if (item.lastSeenAt === null) checks.add("products without the date the service saw them", item.externalId);
  return { pageUrl, seenAt: item.lastSeenAt };
}
