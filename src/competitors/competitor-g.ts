// competitor-g's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти») in
// the shared model. A record is one product page; each article (a colour, a size or another choice) is our variant with
// its own EAN, stock and scale from its smallest order up. Prices are per piece without VAT and, but for the products
// scaleTermsOf tells apart, without printing; what the printing costs the site works out for one order at a time, so the
// record has none of it. Articles the shop shows and does not sell (unavailable_articles) stay in the raw record only.
import { arrivalsInOrder, type Checks, uniqueRecords } from "../suppliers/checks.js";
import { cleanText, parseDate, parseInteger, parseUrl } from "../suppliers/normalize.js";
import type { ModelInput, PhotoInput, StockInput, VariantInput } from "../suppliers/types.js";
import { eanOf, pricesOf, stockOf } from "./competitor-b.js";
import { type Article, galleryOf, orderedSteps } from "./competitor-c.js";
import { onlyOne, optionsOf } from "./competitor-d.js";
import { LANGUAGE, modelBase, pageAttributes, propertiesOf, type Row, supplierAttributes, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";
import type { PriceTerms } from "./supplier-codes.js";

// The site's word for an article without a choice, after the colour in the name of a page of one article
const DEFAULT_CHOICE = /, Standardoption$/;
// A page of one article may write the product's name before the article's: "Kalender Beispiel, Kalender Beispiel - A4"
const REPEATED_NAME = /^(.{5,}), (?=\1(?![\p{L}\p{N}]))/u;
// UTF-8 read as Windows-1252 on the site's own pages ("TaschenschirmhÃ¼lle"): ä, ö, ü, Ä, Ö, Ü and ß
const BROKEN_LETTER = /Ã[¤¶¼„–œŸ]/;
// A picture's file is named by its content, and one uploaded again for another article has a number after it
// (downloaded twice and compared, 2026-12-29)
const PICTURE_NAME = /\/([0-9a-f]{64})(?:_\d+)*\.[a-z]+$/i;
// "10000.0 Mililiter", spelled so there, or a bare number of litres: of 221 products whose text names a capacity too,
// 194 give the same (2026-12-29). In M3 the same property is the size of a box of many.
const VOLUME = /^([\d.,]+)\s*(mililiter|m3)?$/i;
// A side with its label: "L: 170 B: 130 H: 60 mm", "Länge: 9 cm, Breite: 7 cm", "H: 146 mm Ø 11 mm"
const SIDE = /(?:^|[\s,;/])(ø|[lbhtd]|länge|breite|höhe|tiefe|durchmesser)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)?(?=$|[\s,;/])/gi;
const DIAMETER_LABEL = /^(?:ø|d|durchmesser)$/i;
const BETWEEN_SIDES = /[\s,;/]/g;
const MILLIMETRES_BEFORE_NEXT_SIDE = /\s*mm(?=\s*x)/gi;
const MILLIMETRES = /mm\b/i;
const CENTIMETRES = /\d\s*cm\b/i;
// The service gives these always, null or empty where the site has nothing (every record of the feed, 2026-12-29): one
// that is missing was renamed, and would read as a product without it
const PRODUCT_FIELDS = ["description", "brand", "material", "dimensions", "properties", "print_methods", "print_positions", "unavailable_articles"];
const ARTICLE_FIELDS = ["size", "options", "weight_kg", "image_url"];
const STOCK_FIELDS = ["incoming"];

function countMissing(row: Row, fields: string[], label: string, checks: Checks, example: string): void {
  for (const field of fields) if (row[field] === undefined) checks.add(`${label} without the field ${field}`, example);
}

function articleStock(row: Row | undefined, sku: string, checks: Checks): StockInput | null {
  const counted = stockOf({ stock_quantity: row?.quantity }, checks, sku);
  if (row) countMissing(row, STOCK_FIELDS, "stock rows", checks, sku);
  if (!counted) return null;
  const arrivals = arrivalsInOrder(checks.records(row?.incoming, "arrivals", sku).map((arrival) => ({
    date: checks.read("arrival dates", arrival.expected_on, parseDate, sku),
    quantity: checks.read("arrival quantities", arrival.quantity, parseInteger, sku),
  })), checks, sku);
  return {
    ...counted, arrivals, nextArrivalQuantity: arrivals[0]?.quantity ?? null, nextArrivalDate: arrivals[0]?.date ?? null,
  };
}

function articlesOf(records: [string, Row][], data: Row, checks: Checks, example: string): Article[] {
  const stock = new Map(checks.records(data.stock, "stock rows", example).map((row) => [cleanText(row.article_number), row]));
  return records.map(([sku, article]) => {
    countMissing(article, ARTICLE_FIELDS, "articles", checks, sku);
    const colour = cleanText(article.color);
    if (!colour) checks.add("articles without a colour", sku);
    const ean = eanOf(article, checks, sku);
    if (!ean) checks.add("articles without an EAN", sku);
    const options = optionsOf(article, checks, sku);
    // Two articles of one product may be two of a supplier's models, so each names its own (src/competitors/match.ts)
    const { supplierRef } = supplierAttributes("competitor-g", sku, checks, sku);
    const variant: VariantInput = {
      sku, externalId: null, ean, color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null, colorGroup: null,
      size: cleanText(article.size), status: null, offer: null, printing: null,
      attributes: { ...(options.length ? { options } : {}), ...(supplierRef ? { supplierRef } : {}) },
      prices: pricesOf({ currency: data.currency, price_tiers: orderedSteps(article, sku, checks) }, checks, sku),
      stock: articleStock(stock.get(sku), sku, checks),
    };
    return { sku, imageUrl: parseUrl(article.image_url), look: JSON.stringify([colour, options]), variant };
  });
}

// The links of one picture as one photo of every article that shows it: a family repeats the pictures of its details
// for each colour (35 thousand of 215 thousand links, 2026-12-29). The import keeps an article's first place of a photo
function onePerPicture(photos: PhotoInput[]): PhotoInput[] {
  const pictures = new Map<string, PhotoInput>();
  for (const photo of photos) {
    const picture = PICTURE_NAME.exec(photo.url)?.[1] ?? photo.url;
    const known = pictures.get(picture);
    pictures.set(picture, known ? { ...known, variantLinks: [...known.variantLinks, ...photo.variantLinks] } : photo);
  }
  return [...pictures.values()];
}

// A page of one article has the article's colour at the end of its name ("Flasche Beispiel - rot"), which is
// the variant's
function nameOf(written: string, articles: Article[]): string {
  const name = written.replace(REPEATED_NAME, "").replace(DEFAULT_CHOICE, "");
  const colour = articles.length === 1 ? articles[0]?.variant.color[LANGUAGE] : undefined;
  return colour && name.toLowerCase().endsWith(` - ${colour.toLowerCase()}`) ? name.slice(0, -` - ${colour}`.length) : name;
}

function volumeOf(properties: Map<string, string>, checks: Checks, example: string): string | null {
  const written = properties.get("Volumen");
  if (written === undefined) return null;
  const [, amount, unit] = VOLUME.exec(written) ?? [];
  if (!amount) checks.add("unreadable volumes", example);
  if (!amount || unit?.toLowerCase() === "m3") return null;
  return `${amount} ${unit ? "ml" : "l"}`;
}

// Sides side by side, as the shared parser reads them (src/suppliers/specs.ts): of labelled ones it would take the only
// one beside a unit, and of "80 mm x 60 mm" too. Text of any other form stays as written.
function dimensionsOf(written: string | null): string | null {
  if (written === null) return null;
  const sides = [...written.matchAll(SIDE)];
  const units = new Set(sides.flatMap(([, , , unit]) => unit?.toLowerCase() ?? []));
  const rest = written.replace(SIDE, "").replace(BETWEEN_SIDES, "");
  if (sides.length < 2 || units.size !== 1 || rest) {
    const joined = written.replace(MILLIMETRES_BEFORE_NEXT_SIDE, "");
    // Of two units the last one would count for both sides
    return MILLIMETRES.test(joined) && !CENTIMETRES.test(written) ? joined : written;
  }
  return `${sides.map(([, label = "", side]) => (DIAMETER_LABEL.test(label) ? `ø ${side}` : side)).join(" x ")} ${[...units].join("")}`;
}

// The products the shop sells with printing only are of two kinds, and the record tells them by the choice of printing
// alone: where the number of print colours is chosen, the printing is paid on top (branded pens, from +0.11 to +0.42 a
// piece); where there is nothing to choose, the scale holds it, and the shop's calculator adds 0.00 a piece and at most
// a setup (calendars, sweets, cosmetics). Checked on 15 pages of 6 of the 7 wholesalers of such products, 2026-12-29.
function scaleTermsOf(data: Row, methods: Row[], checks: Checks, example: string): PriceTerms {
  if (data.is_print_only === false) return "unprinted-net";
  const colours = methods.map((method) => method.colors);
  if (data.is_print_only !== true || !colours.length || colours.some((count) => count !== null && !Number.isInteger(count))) {
    checks.add("products that do not say whether their price holds the printing", example);
    return "print-unknown-net";
  }
  if (new Set(colours).size > 1) {
    checks.add("products sold with printing only, paid on top", example);
    return "unprinted-print-required";
  }
  checks.add("products sold with printing only, which their price holds", example);
  return "printed-net";
}

const namesOf = (names: (string | null)[]): string[] => [...new Set(names.filter((name) => name !== null))];

export function competitorGModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const written = cleanText(data.name);
  if (!written) {
    checks.add("products without a name", externalId);
    return null;
  }
  if (!Array.isArray(data.articles)) {
    checks.add("products without a list of articles", externalId);
    return null;
  }
  countMissing(data, PRODUCT_FIELDS, "products", checks, externalId);
  const records = uniqueRecords(checks.records(data.articles, "articles", externalId), "article_number", new Set(), "articles", checks, externalId);
  const articles = articlesOf(records, data, checks, externalId);
  if (!articles.length) {
    checks.add("products the shop shows and does not sell, without an article", externalId);
    return null;
  }
  // The shop's number, which the page's address has; the id of its database, which no page shows, is the external id
  const code = cleanText(data.sku);
  if (!code) checks.add("products without the shop's number", externalId);
  if (BROKEN_LETTER.test(`${written} ${cleanText(data.description) ?? ""}`)) checks.add("texts with broken letters on the site", code ?? externalId);
  const properties = propertiesOf(data, checks, externalId);
  const material = cleanText(data.material);
  const dimensions = cleanText(data.dimensions);
  // The weight of a piece without its packaging, where it is one for all sizes
  const kilograms = cleanText(onlyOne([...new Set(records.map(([, article]) => article.weight_kg))]));
  const methods = checks.records(data.print_methods, "print methods", externalId);
  return {
    ...modelBase(item, data, checks),
    code: code ?? externalId,
    externalId,
    name: { [LANGUAGE]: nameOf(written, articles) },
    material: material ? { [LANGUAGE]: material } : {},
    brand: cleanText(data.brand),
    dimensions: dimensionsOf(dimensions),
    specFields: { volume: volumeOf(properties, checks, externalId), texts: [] },
    weightGrams: weightGrams(kilograms ? `${kilograms} kg` : undefined, checks, externalId),
    printing: {
      techniques: namesOf(methods.map((method) => cleanText(method.technique) ?? cleanText(method.name))),
      positions: namesOf(checks.records(data.print_positions, "print positions", externalId).map((position) => cleanText(position.name))),
    },
    attributes: {
      ...pageAttributes(item, checks), priceTerms: scaleTermsOf(data, methods, checks, externalId),
      // As written, with the labels of the sides; the country in German words, unlike the ISO code of a model
      dimensions, countryOfOrigin: cleanText(data.country_of_origin), customsCode: cleanText(data.customs_code),
      weightWithPackaging: cleanText(data.weight_with_packaging), properties: Object.fromEntries(properties),
    },
    photos: onePerPicture(galleryOf(data, articles, null, checks, externalId)),
    variants: articles.map((article) => article.variant),
  };
}
