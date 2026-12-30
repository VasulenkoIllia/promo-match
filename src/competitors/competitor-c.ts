// competitor-c's records (the collection service's product record of the source; docs/integrations.md, «Конкуренти») in
// the shared model. A record is one product page; each article (a colour, a size or another choice) is our variant with
// its own EAN, stock and prices. Prices: the article's scale per piece without printing and VAT, the smallest order
// primary; the printing, its setup and the handling are charges of their own and stay in the raw record. A part of the
// products is sold with printing only: their price terms say so. Articles the shop shows and does not sell
// (unavailable_articles) stay in the raw record only.
import type { Checks } from "../suppliers/checks.js";
import { cleanText, isBlank, parseMinQuantity, parseUrl } from "../suppliers/normalize.js";
import type { ModelInput, PhotoInput, StockInput, VariantInput } from "../suppliers/types.js";
import { eanOf, pricesOf, stockOf } from "./competitor-b.js";
import { optionsOf } from "./competitor-d.js";
import { LANGUAGE, modelBase, pageAttributes, propertiesOf, type Row, weightGrams } from "./normalize.js";
import type { ScrapedItem } from "./scraper-api.js";
import type { PriceTerms } from "./supplier-codes.js";

const SIZE_LABEL = "Konfektionsgröße";
const SIDES = ["Länge", "Breite", "Höhe"];
const DIAMETER = "Durchmesser";
const DIAMETER_SIGN = /^[ø⌀∅]\s*/i;
const PRINT_CHARGE = "print";
// The shop's resized copy of a photo: /media/catalog/product/cache/<32 hex digits>/9/0/900.jpg beside /media/catalog/product/9/0/900.jpg
const RESIZED_FOLDER = /\/cache\/[0-9a-f]{32}\//;

// The article's scale from its smallest order on, for pricesOf. A step holds from its quantity up, and base_price below
// the first one, even where it is lower: the shop's own calculator asks 1.06 a piece for 48 and 1.59 for 55 (2026-12-28).
// The smallest order takes the highest step it reaches; the steps under it, which the shop's page lists and its form
// refuses, are left out. competitor-g's articles too
export function orderedSteps(article: Row, sku: string, checks: Checks): unknown[] {
  if (!Array.isArray(article.price_tiers)) {
    checks.add("articles without a list of price tiers", sku);
    return [];
  }
  const minimum = checks.read("minimum quantities", article.min_quantity, parseMinQuantity, sku);
  if (minimum === null) {
    checks.add("articles without a minimum quantity", sku);
    return [];
  }
  const tiers = checks.records(article.price_tiers, "price tiers", sku)
    .map((tier) => ({ tier, quantity: parseMinQuantity(tier.quantity) }));
  const reached = tiers.filter(({ quantity }) => quantity !== null && quantity <= minimum)
    .toSorted((left, right) => (right.quantity ?? 0) - (left.quantity ?? 0))[0];
  // A step whose quantity cannot be read stays for pricesOf to count
  const further = tiers.filter(({ quantity }) => quantity === null || quantity > minimum).map(({ tier }) => tier);
  const price = reached ? reached.tier.price : article.base_price;
  // The next step would pass for the smallest order then
  if (isBlank(price)) checks.add("articles without a price for their smallest order", sku);
  return [{ quantity: minimum, price }, ...further];
}

// None where the shop says only that the article is there now ("SOFORT"), without a number
function articleStock(row: Row | undefined, sku: string, checks: Checks): StockInput | null {
  if (row?.is_available_at_once === true && isBlank(row.quantity)) {
    checks.add("articles in stock without a quantity", sku);
    return null;
  }
  return stockOf({ stock_quantity: row?.quantity }, checks, sku);
}

// competitor-g's too
export interface Article {
  sku: string;
  // Its first photo of the gallery; the site leaves it out of most further sizes of a colour
  imageUrl: string | null;
  // The colour and every other choice but the size: articles that look the same
  look: string;
  variant: VariantInput;
}

interface PrintedArticle extends Article {
  isPrintOnly: boolean;
}

function articlesOf(data: Row, checks: Checks, example: string): PrintedArticle[] {
  if (!Array.isArray(data.variants)) checks.add("products without a list of articles", example);
  const stock = new Map(checks.records(data.stock, "stock rows", example).map((row) => [cleanText(row.article_number), row]));
  return checks.records(data.variants, "articles", example).flatMap((article): PrintedArticle[] => {
    const sku = cleanText(article.article_number);
    if (!sku) {
      checks.add("articles without a number", example);
      return [];
    }
    const colour = cleanText(article.color);
    if (!colour) checks.add("articles without a colour", sku);
    const ean = eanOf(article, checks, sku);
    if (!ean) checks.add("articles without an EAN", sku);
    const chosen = optionsOf(article, checks, sku);
    const options = chosen.filter((option) => option.label !== SIZE_LABEL);
    const isPrintOnly = article.is_print_only === true;
    const variant: VariantInput = {
      sku, externalId: null, ean, color: colour ? { [LANGUAGE]: colour } : {}, colorCode: null, colorGroup: null,
      size: chosen.find((option) => option.label === SIZE_LABEL)?.value ?? null, status: null, offer: null, printing: null,
      attributes: { ...(options.length ? { options } : {}), ...(isPrintOnly ? { isPrintOnly } : {}) },
      prices: pricesOf({ currency: data.currency, price_tiers: orderedSteps(article, sku, checks) }, checks, sku),
      stock: articleStock(stock.get(sku), sku, checks),
    };
    return [{ sku, imageUrl: parseUrl(article.image_url), look: JSON.stringify([colour, options]), isPrintOnly, variant }];
  });
}

// The file a photo's link leads to. Since 2026-12-26 the service gives an article's photo without the folder of the resized
// copies the gallery's links have: compared as they are, a third of the articles (33 725 of 105 256) lost their photo
const fileOf = (url: string): string => url.replace(RESIZED_FOLDER, "/");

// The gallery goes article by article: an article's image_url is the first of its photos, and those after it are its own
// up to the next article's (checked on the photos whose file names an article, 2026-12-28: 205 thousand agree, 404 name
// another). Photos of an article the shop does not sell are tied to none. competitor-g's gallery is made the same way:
// the service puts the photos of one article after another's
export function galleryOf(data: Row, articles: Article[], openingSku: string | null, checks: Checks, example: string): PhotoInput[] {
  const images = Array.isArray(data.images) ? data.images : [];
  const urls = [...new Set(images.map(parseUrl).filter((url) => url !== null))];
  if (urls.length < images.length) checks.add("photo links that are not https or repeat", example);
  if (!urls.length) checks.add("products without photos", example);
  const files = new Set(urls.map(fileOf));
  const imageOfLook = new Map(articles.flatMap(({ look, imageUrl }) => (imageUrl ? [[look, fileOf(imageUrl)] as const] : [])).reverse());
  const owners = new Map<string, string[]>();
  for (const { sku, imageUrl, look } of articles) {
    const first = imageUrl ? fileOf(imageUrl) : imageOfLook.get(look);
    if (first) owners.set(first, [...owners.get(first) ?? [], sku]);
    else if (urls.length) checks.add("articles without a photo of their own", sku);
    if (first && !files.has(first)) checks.add("articles whose photo is not in the gallery", sku);
  }
  for (const article of checks.records(data.unavailable_articles, "unavailable articles", example)) {
    const imageUrl = parseUrl(article.image_url);
    const file = imageUrl && fileOf(imageUrl);
    if (file && !owners.has(file)) owners.set(file, []);
  }
  const shown = new Map<string, number>();
  let current = articles.filter(({ sku }) => sku === openingSku).map(({ sku }) => sku);
  return urls.map((url, position) => {
    current = owners.get(fileOf(url)) ?? current;
    const variantLinks = current.map((sku) => {
      const place = shown.get(sku) ?? 0;
      shown.set(sku, place + 1);
      return { sku, position: place };
    });
    return { url, urlLarge: null, kind: null, position, variantLinks };
  });
}

// "33 cm x 20 cm x 5 cm", "25.5 cm x ø 7,3 cm"
function dimensionsOf(properties: Map<string, string>): string | null {
  const diameter = properties.get(DIAMETER)?.replace(DIAMETER_SIGN, "");
  const sides = [...SIDES.flatMap((side) => properties.get(side) ?? []), ...(diameter ? [`ø ${diameter}`] : [])];
  return sides.length ? sides.join(" x ") : null;
}

const namesOf = (rows: Row[]): string[] => [...new Set(rows.flatMap((row) => cleanText(row.name) ?? []))];

// What can be printed and where, by name; the prices of each stay in the raw record
function printingOf(data: Row, checks: Checks, example: string): { techniques: string[]; positions: string[] } {
  const charges = checks.records(data.charges, "charges", example);
  const layouts = checks.records(data.print_layouts, "print layouts", example);
  return {
    techniques: namesOf(charges.filter((charge) => charge.kind === PRINT_CHARGE)),
    positions: namesOf(layouts.flatMap((layout) => checks.records(layout.positions, "print positions", example))),
  };
}

// One word for the product: where only some of its articles need printing, the price of each is still without it
function scaleTermsOf(articles: PrintedArticle[], checks: Checks, example: string): PriceTerms {
  const printOnly = articles.filter((article) => article.isPrintOnly).length;
  if (!printOnly) return "unprinted-net";
  if (printOnly === articles.length) {
    checks.add("products sold with printing only", example);
    return "unprinted-print-required";
  }
  checks.add("products with some articles sold with printing only", example);
  return "unprinted-net";
}

export function competitorCModel(item: ScrapedItem, checks: Checks): ModelInput | null {
  const { data, externalId } = item;
  const name = cleanText(data.name);
  if (!name) {
    checks.add("products without a name", externalId);
    return null;
  }
  const articles = articlesOf(data, checks, externalId);
  if (!articles.length) {
    checks.add("products the shop shows and does not sell, without an article", externalId);
    return null;
  }
  const properties = propertiesOf(data, checks, externalId);
  const material = cleanText(data.material);
  const openingSku = cleanText(data.article_number);
  return {
    ...modelBase(item, data, checks),
    name: { [LANGUAGE]: name },
    material: material ? { [LANGUAGE]: material } : {},
    brand: cleanText(data.brand),
    dimensions: dimensionsOf(properties),
    specFields: { volume: properties.get("Kapazität") ?? null, texts: [], gsm: properties.get("Grammatur") ?? null },
    weightGrams: weightGrams(properties.get("Gewicht (netto)"), checks, externalId),
    printing: printingOf(data, checks, externalId),
    attributes: {
      ...pageAttributes(item, checks), priceTerms: scaleTermsOf(articles, checks, externalId),
      modelNumber: cleanText(data.sku), articleNumber: openingSku, subtitle: cleanText(data.short_description),
      badges: data.badges, properties: Object.fromEntries(properties),
    },
    photos: galleryOf(data, articles, openingSku, checks, externalId),
    variants: articles.map((article) => article.variant),
  };
}
