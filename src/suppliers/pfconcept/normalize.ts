// The PF Concept feeds in the shared model (docs/integrations.md, «PF Concept XML»): the product feed is one record per
// model with its items (variants). Every fact sits on the item; category, material, brand and country are the same in all
// items of a model (2026-12-10), so a model takes its facts from its first item by code and counts one whose items differ.
// Prices and stock join by the item's code. The German feed gives the same texts in German for the screen
// (src/suppliers/languages.ts). Pure.
import { Checks, compareCodes, hasLeftoverEntity } from "../checks.js";
import { FeedError } from "../errors.js";
import { addGerman, type ModelTexts } from "../languages.js";
import { cleanText, isBlank, localized, parseDate, parseDecimal, parseGrams, parseInteger, rawRecords, restOf } from "../normalize.js";
import type { ModelInput, NormalizedCatalog, PhotoInput, PrintTechniqueInput, VariantInput } from "../types.js";
import { pfconceptPrices, pfconceptStock } from "./offer.js";
import { pfconceptPrintTechniques } from "./print-codes.js";
import type { ColorRecord, GermanModel, PriceItem, PrintCode, ProductItem, ProductModel, StockItem } from "./records.js";

const LANGUAGE = "en";
// The print price feed says language="DE"; its names are German or English
const TECHNIQUE_LANGUAGE = "de";
// The photos on PF Concept's image server by the feed's file name, in 500x500, 1600x1600 and 3000x3000 (2026-12-10):
// 1600 serves the screen and the vectors, a 3000 one is near 2 MB
export const PHOTO_BASE = "https://images.pfconcept.com/ProductImages_All/JPG/1600x1600/";
// A name may hold spaces ("10098340_B1 - Copy.jpg" is on the server); a field now and then two names after a comma
const PHOTO_FILE = /^[\w .-]+\.(?:jpe?g|png)$/i;
const FILE_SEPARATOR = ",";
// The order a variant shows its pictures in: the product first, those with a sample logo last. The embeddings take a
// variant's first three (src/embeddings/store.ts).
const PHOTO_ORDER = ["imageMain", "imageFront", "imageBack", "imageExtra1", "imageExtra2", "imageExtra3", "imageDetail1",
  "imageDetail2", "imageDetail3", "imageModel", "imageGroup", "imageMood1", "imageMood2", "imageMood3", "imagePackage",
  "imageLogoY1", "imageLogoY2", "imageLogoY3"];
const NO_BRAND = "Unbranded";
// isDiscontinued is true or false; anything else is counted and read as not discontinued
const DISCONTINUED = "true";
const CONTINUED = "false";
const CAPACITY = "pa_capacityMilliliters";
const SHEETS = "pa_numberOfSheets";
// launchDate is MM-DD-YYYY
const US_DATE = /^(\d{2})-(\d{2})-(\d{4})$/;
const SIDES = ["lengthCm", "widthCm", "heightCm"];
const CATEGORY_LEVELS = 2;
// A feed whose shape changed reads as records without codes or joins: 2026-12-10 had 0.5% of variants without a price,
// 0.1% without stock and no model left out. Over the larger of the two limits the import stops before it writes, as
// for German texts (src/suppliers/languages.ts), rather than deactivate what the feed still has.
const MAX_MISSING_SHARE = 0.2;
const MIN_MISSING_TO_STOP = 20;
// Read into columns, the variant's printing or nowhere (weight is the model's); the rest of an item's texts go to the
// variant's attributes as they are
const MAPPED_ITEM_FIELDS = new Set(["size", "material", "brand", "countryOfOrigin", "eanCode", "launchDate", "isDiscontinued"]);
const MAPPED_MEASUREMENTS = new Set(["weightGr"]);

export interface PfconceptFeeds {
  products: ProductModel[];
  // The same catalogue in German: its texts only
  productsDe: GermanModel[];
  prices: PriceItem[];
  stock: StockItem[];
  printCodes: PrintCode[];
  // The stock feed's last-modified as an ISO time
  stockUpdatedAt: string | null;
  // The day the feeds were read, YYYY-MM-DD: a promotion counts within its dates
  today: string;
}

interface Joined {
  prices: Map<string, PriceItem>;
  stock: Map<string, StockItem>;
  stockUpdatedAt: string | null;
  today: string;
}

// The names of a variant's colours once each, joined: "Black/White"
function unique(names: (string | null)[]): string | null {
  const values = [...new Set(names.filter((name): name is string => name !== null))];
  return values.length ? values.join("/") : null;
}

// "Lime" for one colour, "Black/White" for two: the colour groups of a search read each name
function colorName(colors: ColorRecord[]): string | null {
  return unique(colors.map((color) => cleanText(color.name)));
}

// The group and the category; a path short of either is no path
function categoryPath(category: Record<string, string>): string[] {
  const levels = [cleanText(category.groupDesc), cleanText(category.catDesc)].filter((level) => level !== null);
  return levels.length === CATEGORY_LEVELS ? levels : [];
}

// "150 x 120 cm" as the feed combines it, else the sides it gives
export function dimensionsOf(measurements: Record<string, string>): string | null {
  const combined = cleanText(measurements.SizeCombined);
  if (combined) return combined;
  const sides = SIDES.map((side) => cleanText(measurements[side])).filter((side) => side !== null);
  const diameter = cleanText(measurements.diameterCm);
  const parts = [...(sides.length ? [sides.join(" x ")] : []), ...(diameter ? [`Ø ${diameter}`] : [])];
  return parts.length ? `${parts.join(" x ")} cm` : null;
}

// A day that exists, as YYYY-MM-DD
export function isoLaunchDate(value: string): string | null {
  const [, month, day, year] = US_DATE.exec(cleanText(value) ?? "") ?? [];
  return month && day && year ? parseDate(`${year}-${month}-${day}`) : null;
}

// The pictures of the item by PHOTO_ORDER, a name the order does not know after them; each file once
function photoFiles(item: ProductItem, checks: Checks): [string, string][] {
  const rank = (kind: string) => (PHOTO_ORDER.includes(kind) ? PHOTO_ORDER.indexOf(kind) : PHOTO_ORDER.length);
  const files = new Map<string, string>();
  for (const [kind, value] of [...item.images].sort(([left], [right]) => rank(left) - rank(right))) {
    const names = value.split(FILE_SEPARATOR).map((name) => cleanText(name)).filter((name) => name !== null);
    if (names.length && !PHOTO_ORDER.includes(kind)) checks.add("photo fields of an unknown name", `${item.code} ${kind}`);
    for (const file of names) {
      if (!PHOTO_FILE.test(file)) checks.add("photo file names that do not read", item.code);
      else if (!files.has(file)) files.set(file, kind);
    }
  }
  return [...files];
}

function addPhotos(item: ProductItem, photos: Map<string, PhotoInput>, checks: Checks): void {
  const files = photoFiles(item, checks);
  if (!files.length) checks.add("variants without photos", item.code);
  files.forEach(([file, kind], position) => {
    const url = `${PHOTO_BASE}${encodeURIComponent(file)}`;
    let photo = photos.get(url);
    if (!photo) {
      photo = { url, urlLarge: null, kind, position: photos.size, variantLinks: [] };
      photos.set(url, photo);
    }
    photo.variantLinks.push({ sku: item.code, position });
  });
}

function codesOf(price: PriceItem | undefined): string[] {
  return (price?.decoCharge ?? "").split(",").map((code) => cleanText(code)).filter((code) => code !== null);
}

// The default print position of the catalogue and the codes of the price feed; null when there is neither
function printingOf(item: ProductItem, price: PriceItem | undefined, checks: Checks): unknown {
  const position = restOf(item.decoration, new Set());
  const codes = codesOf(price);
  if (!codes.length) checks.add("variants without print codes", item.code);
  if (!codes.length && !Object.keys(position).length) return null;
  const minQuantity = price ? checks.read("print minimum quantities", price.minDecoQty, parseInteger, item.code) : null;
  return { default: position, codes, minQuantity };
}

function itemAttributes(item: ProductItem, checks: Checks): Record<string, unknown> {
  const launchDate = cleanText(item.fields.launchDate);
  const isoDate = launchDate ? isoLaunchDate(launchDate) : null;
  if (launchDate && !isoDate) checks.add("unreadable launch dates", item.code);
  // The base colour, hex and PMS of each colour; its name is the variant's colour
  const colors = item.colors.map((color) => restOf({ ...color }, new Set(["name"]))).filter((color) => Object.keys(color).length);
  const groups = {
    measurements: restOf(item.measurements, MAPPED_MEASUREMENTS), packaging: restOf(item.packaging, new Set()),
  };
  const lists = {
    colors, themes: item.themes.map(cleanText).filter((theme) => theme !== null),
    relatedItems: item.related.map(cleanText).filter((code) => code !== null),
  };
  return {
    ...restOf(item.fields, MAPPED_ITEM_FIELDS),
    ...(isoDate ? { launchDate: isoDate } : {}),
    ...Object.fromEntries(Object.entries(groups).filter(([, group]) => Object.keys(group).length)),
    ...Object.fromEntries(Object.entries(lists).filter(([, list]) => list.length)),
  };
}

function variantOf(item: ProductItem, joined: Joined, checks: Checks): VariantInput {
  const price = joined.prices.get(item.code);
  const { prices, offer, promotion } = pfconceptPrices(price, joined.today, checks);
  if (!prices.length) checks.add("variants without a price", item.code);
  else if (!prices.some((each) => each.isPrimary)) checks.add("variants without a net price", item.code);
  const { stock, attributes: stockAttributes } = pfconceptStock(joined.stock.get(item.code), joined.stockUpdatedAt, checks);
  if (!stock) checks.add("variants without stock", item.code);
  const mark = cleanText(item.fields.isDiscontinued)?.toLowerCase();
  if (mark !== DISCONTINUED && mark !== CONTINUED) checks.add("discontinued marks other than true or false", item.code);
  const isDiscontinued = mark === DISCONTINUED;
  if (isDiscontinued) checks.add("discontinued variants", item.code);
  if (!colorName(item.colors)) checks.add("variants without a colour", item.code);
  return {
    sku: item.code, externalId: null, ean: cleanText(item.fields.eanCode), color: localized({ [LANGUAGE]: colorName(item.colors) }),
    colorCode: unique(item.colors.map((color) => cleanText(color.code))),
    colorGroup: unique(item.colors.map((color) => cleanText(color.base))),
    size: cleanText(item.fields.size), status: isDiscontinued ? "discontinued" : null, offer,
    printing: printingOf(item, price, checks),
    attributes: { ...itemAttributes(item, checks), ...stockAttributes, ...(promotion ? { promotion } : {}) },
    prices, stock,
  };
}

function modelAttributes(model: ProductModel): Record<string, unknown> {
  const attributes = restOf(model.attributes, new Set([CAPACITY]));
  return {
    ...restOf(model.fields, new Set(["description", "extDesc", "supplierAddress"])),
    ...(Object.keys(attributes).length ? { attributes } : {}),
  };
}

// What the model reads off its first item, as one text to compare the items by
function modelFacts(item: ProductItem): string {
  return [item.measurements.weightGr, dimensionsOf(item.measurements), item.category.catCode, item.fields.material, item.fields.brand,
    item.fields.countryOfOrigin].map((value) => cleanText(value) ?? "").join("|");
}

// Texts beside the name and the description for the shared parser: the paper or fabric weight, the sheets of a pad
function specTexts(model: ProductModel, head: ProductItem): string[] {
  const sheets = parseInteger(model.attributes[SHEETS]);
  return [cleanText(head.measurements.grammage), sheets ? `${sheets} sheets` : null].filter((text) => text !== null);
}

function modelOf(model: ProductModel, items: ProductItem[], joined: Joined, checks: Checks): ModelInput {
  const head = items[0];
  if (!head) throw new Error(`pfconcept model ${model.code} has no items`);
  // The model takes these from its first item; 2 of 2075 models had items of another weight or size on 2026-12-10
  if (new Set(items.map(modelFacts)).size > 1) checks.add("models whose items differ in weight, size, category, material, brand or country", model.code);
  const photos = new Map<string, PhotoInput>();
  const variants = items.map((item) => {
    addPhotos(item, photos, checks);
    return variantOf(item, joined, checks);
  });
  const path = categoryPath(head.category);
  if (!path.length) checks.add("models without a category", model.code);
  const capacity = parseDecimal(model.attributes[CAPACITY]);
  const brand = cleanText(head.fields.brand);
  const result: ModelInput = {
    code: model.code, externalId: null, name: localized({ [LANGUAGE]: model.fields.description }),
    description: localized({ [LANGUAGE]: model.fields.extDesc }),
    category: path.length ? { [LANGUAGE]: path } : {}, categoryCode: cleanText(head.category.catCode),
    material: localized({ [LANGUAGE]: head.fields.material }), brand: brand === NO_BRAND ? null : brand,
    dimensions: dimensionsOf(head.measurements),
    specFields: { volume: capacity ? `${capacity} ml` : null, texts: specTexts(model, head) },
    weightGrams: checks.read("weights", head.measurements.weightGr, parseGrams, model.code),
    countryOfOrigin: cleanText(head.fields.countryOfOrigin),
    printing: variants[0]?.printing ?? null,
    printTechniques: pfconceptPrintTechniques([...new Set(items.flatMap((item) => codesOf(joined.prices.get(item.code))))]),
    attributes: modelAttributes(model), photos: [...photos.values()], variants,
  };
  if (!result.name[LANGUAGE]) checks.add("models without an English name", model.code);
  if ([result.name, result.description, result.material].some(hasLeftoverEntity)) checks.add("models with an HTML entity left in a text", model.code);
  return result;
}

// The models with their items by code, each item once in the whole catalogue: a repeat, an item or a model without a
// code and a model left without items are counted
function catalogOf(products: ProductModel[], checks: Checks): [ProductModel, ProductItem[]][] {
  const models = new Map<string, [ProductModel, ProductItem[]]>();
  const seen = new Set<string>();
  for (const product of products) {
    const code = cleanText(product.code);
    if (!code) checks.add("models without modelCode");
    else if (models.has(code)) checks.add("models with a repeated modelCode", code);
    if (!code || models.has(code)) continue;
    const items = product.items.flatMap((item) => {
      const sku = cleanText(item.code);
      if (!sku) checks.add("items without itemCode", code);
      else if (seen.has(sku)) checks.add("items with a repeated itemCode", sku);
      if (!sku || seen.has(sku)) return [];
      seen.add(sku);
      return [{ ...item, code: sku }];
    }).sort((left, right) => compareCodes(left.code, right.code));
    if (!items.length) checks.add("models without items", code);
    else models.set(code, [{ ...product, code }, items]);
  }
  return [...models.values()].sort(([left], [right]) => compareCodes(left.code, right.code));
}

// A model's texts in the German feed, by the rule of the English one (modelOf): its first item by code
function germanTexts(models: GermanModel[], checks: Checks): Map<string, ModelTexts> {
  const texts = new Map<string, ModelTexts>();
  for (const model of models) {
    const code = cleanText(model.code);
    if (!code || texts.has(code)) {
      checks.add(code ? "German models with a repeated modelCode" : "German models without modelCode", code ?? undefined);
      continue;
    }
    const items = model.items.filter((item) => !isBlank(item.code))
      .sort((left, right) => compareCodes(left.code, right.code));
    texts.set(code, {
      name: model.name, description: model.description, material: items[0]?.material,
      path: items[0] ? categoryPath(items[0].category) : [],
      // The first record of a code, as the English reading keeps
      colors: new Map(items.toReversed().map((item) => [cleanText(item.code) ?? "", colorName(item.colors)])),
    });
  }
  return texts;
}

function byCode<T extends { code: string }>(records: T[], feed: string, checks: Checks): Map<string, T> {
  const result = new Map<string, T>();
  for (const record of records) {
    const code = cleanText(record.code);
    if (!code) checks.add(`${feed} records without a code`);
    else if (result.has(code)) checks.add(`${feed} records with a repeated code`, code);
    else result.set(code, record);
  }
  return result;
}

// Every code with the name the print price feed gives it; a code of the price feed it lacks is counted
function techniquesOf(printCodes: Map<string, PrintCode>, models: ModelInput[], joined: Joined, checks: Checks): PrintTechniqueInput[] {
  const used = new Set(models.flatMap((model) => model.variants.flatMap((variant) => codesOf(joined.prices.get(variant.sku)))));
  for (const code of used) if (!printCodes.has(code)) checks.add("print codes not in the print price feed", code);
  return [...printCodes].sort(([left], [right]) => compareCodes(left, right))
    .map(([code, record]) => ({ code, name: localized({ [TECHNIQUE_LANGUAGE]: record.name }) }));
}

// Stops on a feed read wrong: too many models left out, or too many variants without a price or stock
function stopOnThinFeeds(productModels: number, models: ModelInput[]): void {
  const variants = models.flatMap((model) => model.variants);
  const missing: [string, number, number][] = [
    ["models of the product feed left out", productModels - models.length, productModels],
    ["variants without a price", variants.filter((variant) => !variant.prices.length).length, variants.length],
    ["variants without stock", variants.filter((variant) => !variant.stock).length, variants.length],
  ];
  if (!models.length) throw new FeedError("pfconcept: no model has items with codes, the product feed changed its shape");
  for (const [what, count, total] of missing) {
    if (count > Math.max(MIN_MISSING_TO_STOP, MAX_MISSING_SHARE * total)) {
      throw new FeedError(`pfconcept: ${count} of ${total} ${what}, a feed changed its shape or was cut`);
    }
  }
}

export function normalizePfconcept(feeds: PfconceptFeeds): NormalizedCatalog {
  const checks = new Checks();
  const catalog = catalogOf(feeds.products, checks);
  const joined: Joined = {
    prices: byCode(feeds.prices, "price", checks), stock: byCode(feeds.stock, "stock", checks),
    stockUpdatedAt: feeds.stockUpdatedAt, today: feeds.today,
  };
  const printCodes = byCode(feeds.printCodes, "print price", checks);
  const english = catalog.map(([model, items]) => modelOf(model, items, joined, checks));
  stopOnThinFeeds(feeds.products.length, english);
  const { models, warnings } = addGerman(english, germanTexts(feeds.productsDe, checks), checks);
  const skus = new Set(catalog.flatMap(([, items]) => items.map((item) => item.code)));
  for (const code of joined.prices.keys()) if (!skus.has(code)) checks.add("price codes without a product", code);
  for (const code of joined.stock.keys()) if (!skus.has(code)) checks.add("stock codes without a product", code);
  const rawOf = <T extends { raw: Record<string, unknown> }>(records: Map<string, T>) =>
    new Map([...records].map(([code, record]) => [code, record.raw]));
  return {
    models,
    techniques: techniquesOf(printCodes, models, joined, checks),
    raw: [
      ...rawRecords("models", new Map(catalog.map(([model]) => [model.code, model.raw]))),
      ...rawRecords("items", new Map(catalog.flatMap(([, items]) => items.map((item) => [item.code, item.raw] as const)))),
      ...rawRecords("prices", rawOf(joined.prices)), ...rawRecords("stock", rawOf(joined.stock)),
      ...rawRecords("printprices", rawOf(printCodes)),
    ],
    fetched: {
      "products en": feeds.products.length, "products de": feeds.productsDe.length, items: skus.size, prices: feeds.prices.length,
      stock: feeds.stock.length, "print prices": feeds.printCodes.length, models: models.length,
    },
    checks: checks.counts,
    examples: checks.examples,
    warnings,
  };
}
