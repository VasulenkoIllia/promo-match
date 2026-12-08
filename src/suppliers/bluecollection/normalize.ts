// Blue Collection feeds in the shared model (docs/integrations.md, «Blue Collection API (Asgard)»): client-products is
// one record per index (a model in one colour) with its prices, stock and marking; the model is the index without the
// colour after its last "-" (02003-03 is 02003 in colour 03). Categories come by id from two lists of their own, the
// current promotions with their EUR prices from promo-prices.
import { lessPercent } from "../axpol/normalize.js";
import {
  Checks, arrivalsInOrder, compareCodes, hasLeftoverEntity, offerOf, recordsByKey, requiredRecords, weightInGrams,
} from "../checks.js";
import { BLUECOLLECTION_DISCOUNT_PERCENT } from "../discounts.js";
import { FeedError } from "../errors.js";
import { cleanText, isRecord, parseDate, parseDecimal, parseInteger, parseUrl, rawRecords, restOf } from "../normalize.js";
import type {
  ArrivalInput, Localized, ModelInput, NormalizedCatalog, OfferKind, PhotoInput, PriceInput, StockInput, VariantInput,
} from "../types.js";
import { bluecollectionPrintTechniques, COLOURS, COUNTRIES } from "./dictionaries.js";

// The supplier's language codes as ISO 639-1: cz is Czech
const LANGUAGES: Readonly<Record<string, string>> = { pl: "pl", en: "en", de: "de", fr: "fr", cz: "cs", it: "it", nl: "nl" };
// Prices in EUR whatever the account's currency (owner's decision 2026-11-23): the catalogue price of each index comes in
// four currencies, and a promotion's price too
const CURRENCY = "EUR";
const PLAIN_DECIMAL = /^\d+(?:\.\d+)?$/;
// material_en, material_pl...: the additional values that give the material in one language
const MATERIAL_ITEM = /^material_([a-z]{2})$/;
const COLOUR_SUFFIX = /^(.+)-[^-]+$/;
// "104.00 x 3.00 x 0.00": millimetres, as product_width, product_height and product_depth give them; a 0 is no side
const SIZE_UNIT = "mm";
const SIDE_MARK = /\s*x\s*/i;
// Materiały promocyjne > Katalogi: «Katalog BLUE COLLECTION 2026» in 6 languages (2026-11-06); its sibling Wzorniki
// (155, sample books) stays
const PRINTED_CATALOGUES_SUBCATEGORY = "154";
const VARIANT_FIELDS = new Set([
  "id", "index", "quantity", "names", "descriptions", "madeof", "marking", "marking_data", "category", "subcategory",
  "additional", "future_delivery", "image", "currency", "catalogue_price", "purchase_price", "sync_flags", "promotion", "sale",
]);

export interface BluecollectionFeeds {
  products: unknown;
  categories: unknown;
  subcategories: unknown;
  promotions: unknown;
}

type Row = Record<string, unknown>;

// "02003-03" -> "02003"; an index without a colour is a model of its own
export function modelCodeOf(index: string): string {
  return COLOUR_SUFFIX.exec(index)?.[1] ?? index;
}

// [{ language: "en", title: "..." }] -> { en: "..." }
function byLanguage(value: unknown, field: string, checks: Checks, code: string): Localized {
  const texts: Localized = {};
  for (const item of checks.records(value, `${field} texts`, code)) {
    const language = LANGUAGES[cleanText(item.language) ?? ""];
    const text = cleanText(item[field]);
    if (language && text) texts[language] = text;
  }
  return texts;
}

// [{ item, value }] -> { item: value } without the empty values
function additionalOf(row: Row, checks: Checks, code: string): Record<string, unknown> {
  const pairs = checks.records(row.additional, "additional values", code).flatMap((pair) => {
    const item = cleanText(pair.item);
    const value = typeof pair.value === "string" ? cleanText(pair.value) : pair.value;
    return item && value !== null && value !== undefined ? [[item, value] as const] : [];
  });
  return Object.fromEntries(pairs);
}

// madeof first: where both are given it puts the main material first more often (an umbrella's polyester before its
// wooden handle), but only a quarter of the records have it. The additional values name the material on nearly every
// record (2026-11-06: 869 of the 877 models without a material).
function materialTexts(row: Row, additional: Record<string, unknown>, checks: Checks, code: string): Localized {
  const madeof = byLanguage(row.madeof, "text", checks, code);
  if (Object.keys(madeof).length) return madeof;
  const texts: Localized = {};
  for (const [item, value] of Object.entries(additional)) {
    const language = LANGUAGES[MATERIAL_ITEM.exec(item)?.[1] ?? ""];
    const text = cleanText(value);
    if (language && text) texts[language] = text;
  }
  return texts;
}

function dimensionsOf(value: unknown): string | null {
  const sides = (cleanText(value) ?? "").split(SIDE_MARK).map(parseDecimal)
    .filter((side): side is string => side !== null && Number(side) > 0).map(Number);
  return sides.length ? `${sides.join(" x ")} ${SIZE_UNIT}` : null;
}

function volumeOf(additional: Record<string, unknown>): string | null {
  const millilitres = parseDecimal(additional.capacity_ml);
  if (millilitres !== null && Number(millilitres) > 0) return `${Number(millilitres)} ml`;
  const litres = parseDecimal(additional.capacity_l);
  return litres !== null && Number(litres) > 0 ? `${Number(litres)} l` : null;
}

// The catalogue price in EUR, from prices: [{ pln, eur, chf, czk }]
function euroCatalogue(row: Row, checks: Checks, sku: string | undefined): string | null {
  const lists = checks.records(row.prices, "catalogue price lists", sku);
  if (lists.length > 1) checks.add("variants with more than one catalogue price list", sku);
  return checks.amount("EUR catalogue prices", lists[0]?.eur, sku);
}

interface PromotionLot {
  minQuantity: number;
  amount: string;
}

interface Promotion {
  // The EUR price for one piece; null: the promotion starts at a larger lot or its price does not read
  piece: string | null;
  // Its tiers from a larger lot, ascending
  lots: PromotionLot[];
}

// The promotion's EUR price for one piece, and its tiers from larger lots. A promotion that starts at a larger lot (35 of
// 415 on 2026-11-23, from 100, 250 or 500) leaves the regular price for one piece, as the account's purchase_price does:
// it is counted. Its tiers are further steps of the price (owner's decision 2026-12-07).
function promotionOf(promotion: Row, checks: Checks, sku: string | undefined): Promotion {
  const tiers = checks.records(promotion.tiers, "promotion tiers", sku);
  if (!tiers.length) {
    checks.add("promotions without tiers", sku);
    return { piece: null, lots: [] };
  }
  const quantities = tiers.map((each) => checks.read("promotion tier quantities", each.from_qty, parseInteger, sku));
  const tier = tiers[quantities.indexOf(1)];
  const lots = lotsOf(tiers, quantities, checks, sku);
  if (!tier) {
    checks.add("promotions only from more than one piece, the regular price taken", sku);
    return { piece: null, lots };
  }
  const amount = checks.amount("promotion EUR prices", tier.eur, sku);
  if (amount === null) checks.add("promotions without an EUR price, the regular price taken", sku);
  else if (!PLAIN_DECIMAL.test(amount)) checks.add("promotion EUR prices not in plain digits, the regular price taken", sku);
  return { piece: amount !== null && PLAIN_DECIMAL.test(amount) ? amount : null, lots };
}

// The tiers from more than one piece, ascending. Every tier left out is counted: one without a quantity, a repeated
// quantity (the first holds, the piece's 1 too, whatever its price), one from less than a piece, one without a plain EUR
// price.
function lotsOf(tiers: Row[], quantities: (number | null)[], checks: Checks, sku: string | undefined): PromotionLot[] {
  const lots: PromotionLot[] = [];
  const seen = new Set<number>();
  tiers.forEach((tier, index) => {
    const minQuantity = quantities[index] ?? null;
    if (minQuantity === null) {
      checks.add("promotion tiers without a quantity, not taken", sku);
      return;
    }
    if (seen.has(minQuantity)) {
      checks.add("promotion tiers with a repeated quantity, the first taken", sku);
      return;
    }
    seen.add(minQuantity);
    if (minQuantity === 1) return;
    if (minQuantity < 1) {
      checks.add("promotion tiers from less than one piece", sku);
      return;
    }
    const amount = checks.amount("promotion lot EUR prices", tier.eur, sku);
    if (amount === null) checks.add("promotion lots without an EUR price, not taken", sku);
    else if (!PLAIN_DECIMAL.test(amount)) checks.add("promotion lot EUR prices not in plain digits, not taken", sku);
    else lots.push({ minQuantity, amount });
  });
  return lots.sort((left, right) => left.minQuantity - right.minQuantity);
}

// A promotion's lots as net prices beside the price for one piece (owner's decision 2026-12-07). A lot above the regular
// price, or with no regular price to set it against, is counted, not taken; so is one dearer than the price for fewer
// pieces (the promotion's for one piece, where it is lower, or a smaller lot taken): a step from a larger lot is never
// dearer.
function lotPrices(promo: Promotion, regular: string | null, checks: Checks, sku: string | undefined): PriceInput[] {
  if (regular === null) {
    promo.lots.forEach(() => checks.add("promotion lots without a regular price, not taken", sku));
    return [];
  }
  let fewer = promo.piece !== null && Number(promo.piece) < Number(regular) ? promo.piece : regular;
  const prices: PriceInput[] = [];
  for (const lot of promo.lots) {
    if (Number(lot.amount) > Number(regular)) {
      checks.add("promotion lots above the regular price, not taken", sku);
    } else if (Number(lot.amount) > Number(fewer)) {
      checks.add("promotion lots dearer than for fewer pieces, not taken", sku);
    } else {
      prices.push({ kind: "net", currency: CURRENCY, ...lot, isPrimary: false, validUntil: null });
      fewer = lot.amount;
    }
  }
  return prices;
}

// A true or false mark of a record; anything else is counted and read as false
function markOf(row: Row, field: string, checks: Checks, sku: string | undefined): boolean {
  if (typeof row[field] !== "boolean") checks.add(`${field} values other than true or false`, sku);
  return row[field] === true;
}

// discount_prices: our discount applies; anything but true or false reads as no discount, the higher price
function hasDiscount(row: Row, checks: Checks, sku: string | undefined): boolean {
  return markOf(row, "discount_prices", checks, sku);
}

// The promotion and sale marks of client-products, as Axpol's (decision 2026-12-07). They name the indexes of the
// current promotions, nearly all of them: a mark without a current promotion, and a current promotion without a mark,
// are counted.
export function bluecollectionOffer(row: Row, promotion: Row | undefined, checks: Checks): OfferKind | null {
  const sku = cleanText(row.index) ?? undefined;
  const offer = offerOf(markOf(row, "promotion", checks, sku), markOf(row, "sale", checks, sku), checks, sku);
  if (offer !== null && !promotion) checks.add("variants marked promotion or sale without a current promotion", sku);
  if (offer === null && promotion) checks.add("current promotions of variants marked neither promotion nor sale", sku);
  return offer;
}

// Our net price in EUR is primary (owner's decision 2026-11-23): a current promotion's price for one piece, else the
// EUR catalogue price less our discount (src/suppliers/discounts.ts; owner's decision 2026-11-23, the account's
// discount_percent, 40 on 2026-11-23, is not read) where discount_prices says it applies, else the whole catalogue
// price (the account's own purchase price of such an index is its catalogue price too). The catalogue price goes beside
// it. The account's purchase_price and currency are left in the raw record. A promotion's tiers from a larger lot follow
// the net price for one piece as its further steps. Beside a current promotion goes the price without it, the regular
// one (decision 2026-12-07), which the screen shows next to the promotion's where that is lower.
export function bluecollectionPrices(row: Row, promotion: Row | undefined, checks: Checks,
  discountPercent = BLUECOLLECTION_DISCOUNT_PERCENT): PriceInput[] {
  const sku = cleanText(row.index) ?? undefined;
  const catalog = euroCatalogue(row, checks, sku);
  const promo = promotion ? promotionOf(promotion, checks, sku) : null;
  if (cleanText(row.price_source) === "promo" && !promotion) checks.add("promo prices without a current promotion", sku);
  const base = { currency: CURRENCY, minQuantity: 1, validUntil: null };
  const catalogPrice = catalog === null ? [] : [{ ...base, kind: "catalog" as const, amount: catalog, isPrimary: false }];
  // A JSON number may read as "1e-7", which lessPercent cannot take; the API gives prices as strings (2026-11-23)
  if (catalog !== null && !PLAIN_DECIMAL.test(catalog)) checks.add("EUR catalogue prices not in plain digits", sku);
  const regular = catalog !== null && PLAIN_DECIMAL.test(catalog)
    ? (hasDiscount(row, checks, sku) ? lessPercent(catalog, discountPercent) : catalog) : null;
  const lots = promo ? lotPrices(promo, regular, checks, sku) : [];
  // Also where the promotion starts at a larger lot: a run size from that lot then shows it next to the lot's price
  const regularPrice = promo !== null && regular !== null ? [{ ...base, kind: "regular" as const, amount: regular, isPrimary: false }] : [];
  if (promo !== null && promo.piece !== null) {
    // The supplier's own rule is the lowest of the two; ours takes the promotion (owner's decision 2026-11-23)
    if (regular !== null && Number(promo.piece) > Number(regular)) checks.add("promotions above the regular price, the promotion taken", sku);
    return [{ ...base, kind: "net", amount: promo.piece, isPrimary: true }, ...lots, ...regularPrice, ...catalogPrice];
  }
  if (cleanText(row.price_source) === "individual") checks.add("individual prices not read, the rule taken", sku);
  return regular === null ? catalogPrice
    : [{ ...base, kind: "net", amount: regular, isPrimary: true }, ...lots, ...regularPrice, ...catalogPrice];
}

export function bluecollectionStock(row: Row, checks: Checks): StockInput | null {
  const sku = cleanText(row.index) ?? undefined;
  const inStock = checks.read("stock quantities", row.quantity, parseInteger, sku);
  if (inStock === null) {
    checks.add("variants left without stock: the quantity does not read", sku);
    return null;
  }
  const arrivals: ArrivalInput[] = arrivalsInOrder(checks.records(row.future_delivery, "arrivals", sku).map((arrival) => ({
    date: checks.read("arrival dates", arrival.date, parseDate, sku),
    quantity: checks.read("arrival quantities", arrival.quantity, parseInteger, sku),
  })), checks, sku);
  return {
    inStock, reserved: null, onOrder: null,
    nextArrivalQuantity: arrivals[0]?.quantity ?? null, nextArrivalDate: arrivals[0]?.date ?? null,
    leadTime: null, arrivals, sourceUpdatedAt: null,
  };
}

interface MarkingPlace {
  code: string | null;
  name: string | null;
  options: { code: string | null; area: string | null; maxColours: number | null }[];
}

function markingPlaces(row: Row, checks: Checks, code: string): MarkingPlace[] {
  return checks.records(row.marking_data, "marking data", code).flatMap((data) =>
    checks.records(data.marking_place, "marking places", code).map((place) => ({
      code: cleanText(place.code), name: cleanText(place.name_pl),
      options: checks.records(place.marking_option, "marking options", code).map((option) => ({
        code: cleanText(option.option_code), area: cleanText(option.option_info),
        maxColours: checks.read("print colour counts", option.max_colors, parseInteger, code),
      })),
    })));
}

function markingTexts(row: Row, checks: Checks, code: string): string[] {
  return checks.records(row.marking, "marking texts", code).map((item) => cleanText(item.text)).filter((text) => text !== null);
}

function colourOf(additional: Record<string, unknown>, checks: Checks): Localized {
  const polish = cleanText(additional.color_product);
  if (!polish) return {};
  const names = COLOURS[polish.toLowerCase()];
  if (!names) checks.add("colours without an English name", polish);
  return names ? { en: names.en, de: names.de, pl: polish } : { pl: polish };
}

function variantOf(sku: string, row: Row, photos: Map<string, PhotoInput>, lists: Lists, checks: Checks): VariantInput {
  const urls = checks.records(row.image, "photos", sku).flatMap((image) => {
    const url = parseUrl(image.url);
    if (!url) checks.add("photo links that are not https URLs", sku);
    return url ? [url] : [];
  });
  urls.forEach((url, position) => {
    let photo = photos.get(url);
    if (!photo) {
      photo = { url, urlLarge: null, kind: null, position: photos.size, variantLinks: [] };
      photos.set(url, photo);
    }
    photo.variantLinks.push({ sku, position });
  });
  if (!urls.length) checks.add("variants without photos", sku);
  const additional = additionalOf(row, checks, sku);
  const promotion = lists.promotions.get(sku);
  const prices = bluecollectionPrices(row, promotion, checks, lists.discountPercent);
  if (!prices.length) checks.add("variants without a price", sku);
  else if (!prices.some((price) => price.isPrimary)) checks.add("variants without a net price", sku);
  return {
    sku, externalId: cleanText(row.id), ean: cleanText(additional.ean_code), color: colourOf(additional, checks),
    colorCode: cleanText(additional.color_code), colorGroup: null, size: null, status: null, offer: bluecollectionOffer(row, promotion, checks), printing: null,
    attributes: { ...restOf(row, VARIANT_FIELDS), additional }, prices, stock: bluecollectionStock(row, checks),
  };
}

// The lists the products are read against, and our discount
interface Lists {
  categories: Map<string, Row>;
  subcategories: Map<string, Row>;
  promotions: Map<string, Row>;
  discountPercent: number;
}

// [category, subcategory] in English, in Polish where the English name is missing
function categoryPath(row: Row, lists: Lists, checks: Checks): string[] {
  return [lists.categories.get(cleanText(row.category) ?? ""), lists.subcategories.get(cleanText(row.subcategory) ?? "")]
    .flatMap((entry) => {
      if (!entry) return [];
      const name = cleanText(entry.en) ?? cleanText(entry.pl);
      if (name && !cleanText(entry.en)) checks.add("categories without an English name", name);
      return name ? [name] : [];
    });
}

// The supplier's own printed catalogues are no products: an active variant with photos would show them in a search by
// photo. Makito's 74 come without variants and so never reach the search; these are left out of the snapshot, and the
// import deactivates them (owner's decision 2026-11-06).
function isPrintedCatalogue(group: [string, Row][]): boolean {
  return cleanText(group[0]?.[1].subcategory) === PRINTED_CATALOGUES_SUBCATEGORY;
}

function modelOf(code: string, group: [string, Row][], lists: Lists, checks: Checks): ModelInput {
  const [, first] = group[0] ?? ["", {}];
  const photos = new Map<string, PhotoInput>();
  const variants = group.map(([sku, row]) => variantOf(sku, row, photos, lists, checks));
  const firstAdditional = variants[0]?.attributes.additional;
  const additional = isRecord(firstAdditional) ? firstAdditional : {};
  const path = categoryPath(first, lists, checks);
  const placesByVariant = group.map(([, row]) => markingPlaces(row, checks, code));
  const texts = group.map(([, row]) => markingTexts(row, checks, code));
  if (!path.length) checks.add("models without a category", code);
  const country = cleanText(additional.country_origin);
  const countryOfOrigin = country ? COUNTRIES[country.toLowerCase()] ?? null : null;
  if (country && !countryOfOrigin) checks.add("countries without an ISO code", country);
  const model: ModelInput = {
    code, externalId: null,
    name: byLanguage(first.names, "title", checks, code), description: byLanguage(first.descriptions, "text", checks, code),
    category: path.length ? { en: path } : {}, categoryCode: cleanText(first.subcategory),
    material: materialTexts(first, additional, checks, code), brand: null, dimensions: dimensionsOf(additional.dimensions),
    specFields: { volume: volumeOf(additional), texts: [] },
    weightGrams: weightInGrams(additional.unit_weight, "kg", checks, code), countryOfOrigin,
    // The Polish marking text and the places with their options, as the supplier groups them
    printing: { text: (texts[0] ?? []).join(","), places: placesByVariant[0] ?? [] },
    printTechniques: bluecollectionPrintTechniques(texts.flat(),
      placesByVariant.flat().flatMap((place) => place.options).flatMap((option) => (option.code ? [option.code] : []))),
    attributes: {}, photos: [...photos.values()], variants,
  };
  if (!model.name.en) checks.add("models without an English name", code);
  if ([model.name, model.description, model.material].some(hasLeftoverEntity)) checks.add("models with an HTML entity left in a text", code);
  return model;
}

// The promotions by index; a day without any is an empty list, not a broken feed. The list holds only the current ones
// (the API's documentation): another is counted and left out, and one that does not say is counted apart, as the adapter
// stops on it (src/suppliers/bluecollection/adapter.ts).
function currentPromotions(value: unknown, checks: Checks): Map<string, Row> {
  if (!Array.isArray(value)) throw new FeedError("promotions: no array of records");
  // Left out before the repeats are counted: a past promotion of an index never hides its current one
  const current = checks.records(value, "promotions records").filter((promotion) => {
    if (promotion.is_current === true && promotion.active === true) return true;
    const doesSay = typeof promotion.is_current === "boolean" && typeof promotion.active === "boolean";
    checks.add(doesSay ? "promotions not current, left out" : "promotions without is_current or active", cleanText(promotion.index) ?? undefined);
    return false;
  });
  return recordsByKey(current, "index", "promotions", checks);
}

export function normalizeBluecollection(feeds: BluecollectionFeeds, discountPercent = BLUECOLLECTION_DISCOUNT_PERCENT):
  NormalizedCatalog {
  const checks = new Checks();
  const products = recordsByKey(requiredRecords(feeds.products, "products", checks), "index", "products", checks);
  const lists: Lists = {
    categories: recordsByKey(requiredRecords(feeds.categories, "categories", checks), "id", "categories", checks),
    subcategories: recordsByKey(requiredRecords(feeds.subcategories, "subcategories", checks), "id", "subcategories", checks),
    promotions: currentPromotions(feeds.promotions, checks),
    discountPercent,
  };
  for (const index of lists.promotions.keys()) {
    if (!products.has(index)) checks.add("promotions of an index not in the products", index);
  }
  const groups = new Map<string, [string, Row][]>();
  for (const [index, row] of [...products].sort(([left], [right]) => compareCodes(left, right))) {
    const code = modelCodeOf(index);
    groups.set(code, [...(groups.get(code) ?? []), [index, row]]);
  }
  const models = [...groups].sort(([left], [right]) => compareCodes(left, right)).flatMap(([code, group]) => {
    if (!isPrintedCatalogue(group)) return [modelOf(code, group, lists, checks)];
    checks.add("printed catalogues left out", code);
    return [];
  });
  return {
    models,
    techniques: [],
    raw: [...rawRecords("client-products", products), ...rawRecords("promo-prices", lists.promotions)],
    fetched: {
      products: products.size, models: models.length, categories: lists.categories.size, subcategories: lists.subcategories.size,
      promotions: lists.promotions.size,
    },
    checks: checks.counts,
    examples: checks.examples,
    warnings: [],
  };
}
