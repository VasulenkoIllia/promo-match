// The Stricker files in the shared model (docs/integrations.md, «Stricker Webservice»): a product is a model, its
// optionals (one per SKU) its variants by ProdReference, the stock joins by Sku. The English files serve the search, the
// category mapping and the shared parser, the German ones the screen (src/suppliers/languages.ts). Owner's decisions
// 2026-12-21: a product of the Stockout catalogue (IsStockOut) is on sale, a variant Stricker will not restock
// (NoReplenishment) is discontinued; prices and stock in ./offer.ts. Pure.
import { Checks, compareCodes, hasLeftoverEntity, recordsByKey, requiredRecords } from "../checks.js";
import { FeedError } from "../errors.js";
import { addGerman, type ModelTexts } from "../languages.js";
import { cleanText, localized, parseGrams, rawRecords, restOf } from "../normalize.js";
import type { ModelInput, NormalizedCatalog, VariantInput } from "../types.js";
import { strickerPrices, strickerStock } from "./offer.js";
import { strickerPhotos } from "./photos.js";
import { LOCATION_FIELD, printLocations, strickerPrintTechniques, strickerTechniques, techniqueNames } from "./print.js";

const LANGUAGE = "en";
// "Writing - Metal Ball pens": the section and the kind
const SUBTYPE_SEPARATOR = " - ";
const LIST_SEPARATOR = ",";
// A file whose shape changed reads as records without codes, joins or a field: 2026-12-21 had 1.5% of variants without
// a price, none without stock, a name, a description, a category or a flag, and no model left out. Over the larger of
// the two limits the import stops before it writes, as for German texts (src/suppliers/languages.ts), rather than
// deactivate what the files still have or overwrite it with empty values.
const MAX_MISSING_SHARE = 0.2;
const MIN_MISSING_TO_STOP = 20;
// Read into columns, the photos or the printing; the SEO fields repeat the code and the name. MainImage and
// AditionalImageList are AllImageList split in every product of 2026-12-21. Properties and OtherDetails go to the shared
// parser and stay as facts; a list of capacities stays as one too.
const MAPPED_PRODUCT_FIELDS = new Set([
  "ProdReference", "Name", "Description", "ShortDescription", "SEOName", "SEOShortDescription", "SEOShortDescriptionCap",
  "Type", "SubType", "SubTypeCode", "Materials", "Brand", "CombinedSizes", "Weight", "WeightGr", "CountryOfOrigin",
  "MainImage", "AllImageList", "AditionalImageList", "CustomizationDefault", "CustomizationDefaultType",
  "CustomizationDefaultTable", "CustomizationDefaultTableMaxColors", "ProductComponentDefaultLocationAreaMM",
]);
const MAPPED_VARIANT_FIELDS = new Set([
  "Sku", "WebSku", "ProdReference", "Size", "ColorDesc1", "ColorDesc2", "ColorCode", "OptionalImage1", "YourPrice",
  "NoReplenishment",
]);
const NO_REPLENISHMENT = "NoReplenishment";
const STOCKOUT = "IsStockOut";
const PRICE_FIELD = /^(?:MinQt|Price)\d+$/;

export interface StrickerFiles {
  products: unknown;
  productsDe: unknown;
  optionals: unknown;
  optionalsDe: unknown;
  stocks: unknown;
  // When the stock file was read: it has no time of its own
  stockUpdatedAt: string | null;
}

type Row = Record<string, unknown>;

interface Joined {
  stock: Map<string, Row>;
  stockUpdatedAt: string | null;
  techniques: Map<string, string>;
}

// The section and the kind of a SubType; one without the separator goes under its Type
export function categoryPath(row: Row): string[] {
  const type = cleanText(row.Type);
  const subType = cleanText(row.SubType);
  const at = subType?.indexOf(SUBTYPE_SEPARATOR) ?? -1;
  const levels = subType && at > 0 ? [subType.slice(0, at), subType.slice(at + SUBTYPE_SEPARATOR.length)] : [type, subType];
  return levels.map((level) => cleanText(level)).filter((level) => level !== null);
}

// "Red" for one colour, "Red/White" for two
function colourName(row: Row): string | null {
  const names = [...new Set([cleanText(row.ColorDesc1), cleanText(row.ColorDesc2)].filter((name) => name !== null))];
  return names.length ? names.join("/") : null;
}

function flagCheck(field: string): string {
  return `${field} other than true or false`;
}

// A flag the files give as a JSON boolean; anything else is counted and read as false (too many stop the import)
function flag(value: unknown, field: string, code: string, checks: Checks): boolean {
  if (typeof value !== "boolean") checks.add(flagCheck(field), code);
  return value === true;
}

function variantAttributes(row: Row): Record<string, unknown> {
  const facts = Object.fromEntries(Object.entries(row).filter(([key]) => !LOCATION_FIELD.test(key) && !PRICE_FIELD.test(key)));
  return restOf(facts, MAPPED_VARIANT_FIELDS);
}

interface Built {
  variant: VariantInput;
  // The technique codes of its print locations
  codes: string[];
}

function variantOf(row: Row, sku: string, isStockout: boolean, joined: Joined, checks: Checks): Built {
  const prices = strickerPrices(row, sku, checks);
  if (!prices.length) checks.add("variants without a price", sku);
  const stock = strickerStock(joined.stock.get(sku), sku, joined.stockUpdatedAt, checks);
  if (!stock) checks.add("variants without stock", sku);
  const isDiscontinued = flag(row.NoReplenishment, NO_REPLENISHMENT, sku, checks);
  if (isDiscontinued) checks.add("discontinued variants (NoReplenishment)", sku);
  const color = colourName(row);
  if (!color) checks.add("variants without a colour", sku);
  const locations = printLocations(row, sku, checks);
  if (!locations.length) checks.add("variants without print codes", sku);
  const variant: VariantInput = {
    sku, externalId: null, ean: null, color: localized({ [LANGUAGE]: color }), colorCode: cleanText(row.ColorCode),
    colorGroup: null, size: cleanText(row.Size), status: isDiscontinued ? "discontinued" : null,
    offer: isStockout ? "sale" : null, printing: locations.length ? { locations } : null,
    attributes: variantAttributes(row), prices, stock,
  };
  return { variant, codes: locations.flatMap((location) => location.codes) };
}

// The suggested print of the product: its technique, table, area and colours
function defaultPrinting(product: Row): Record<string, unknown> | null {
  const printing = restOf({
    default: product.CustomizationDefault, type: product.CustomizationDefaultType, table: product.CustomizationDefaultTable,
    area: product.ProductComponentDefaultLocationAreaMM, maxColors: product.CustomizationDefaultTableMaxColors,
  }, new Set());
  return Object.keys(printing).length ? printing : null;
}

// One capacity for the shared parser ("600 mL"); a list of them is a choice between variants, kept in the facts
function capacityOf(product: Row, code: string, checks: Checks): string | null {
  const capacity = cleanText(product.Capacitys);
  if (!capacity?.includes(LIST_SEPARATOR)) return capacity;
  checks.add("models with a list of capacities, not read as a volume", code);
  return null;
}

function modelOf(product: Row, code: string, rows: [string, Row][], joined: Joined, checks: Checks): ModelInput {
  const isStockout = flag(product.IsStockOut, STOCKOUT, code, checks);
  if (isStockout) checks.add("models of the Stockout catalogue, on sale", code);
  const built = rows.map(([sku, row]) => variantOf(row, sku, isStockout, joined, checks));
  const variants = built.map(({ variant }) => variant);
  const codes = [...new Set(built.flatMap((each) => each.codes))];
  const photos = strickerPhotos(code, product.AllImageList, rows.map(([sku, row]) => ({
    sku, colorCode: cleanText(row.ColorCode), ownFile: cleanText(row.OptionalImage1),
  })), checks);
  const path = categoryPath(product);
  if (!path.length) checks.add("models without a category", code);
  const model: ModelInput = {
    code, externalId: null, name: localized({ [LANGUAGE]: product.Name }), description: localized({ [LANGUAGE]: product.Description }),
    category: path.length ? { [LANGUAGE]: path } : {}, categoryCode: cleanText(product.SubTypeCode),
    material: localized({ [LANGUAGE]: product.Materials }), brand: cleanText(product.Brand), dimensions: cleanText(product.CombinedSizes),
    // The fabric or paper weight has a field of its own: "240 g/m²"
    specFields: {
      volume: capacityOf(product, code, checks), gsm: cleanText(product.WeightGr),
      texts: [product.Properties, product.OtherDetails].map((text) => cleanText(text)).filter((text) => text !== null),
    },
    weightGrams: checks.read("weights", product.Weight, parseGrams, code), countryOfOrigin: cleanText(product.CountryOfOrigin),
    printing: defaultPrinting(product), printTechniques: strickerPrintTechniques(codes, joined.techniques),
    attributes: restOf(product, MAPPED_PRODUCT_FIELDS), photos, variants,
  };
  if (!model.name[LANGUAGE]) checks.add("models without an English name", code);
  if (!model.description[LANGUAGE]) checks.add("models without an English description", code);
  if ([model.name, model.description, model.material].some(hasLeftoverEntity)) checks.add("models with an HTML entity left in a text", code);
  return model;
}

// The variants of each product by its code, each SKU once in the whole catalogue; a variant without a product and a
// product without variants are counted and left out
function variantsByModel(products: Map<string, Row>, optionals: Map<string, Row>, checks: Checks): Map<string, [string, Row][]> {
  const byModel = new Map<string, [string, Row][]>();
  for (const [sku, row] of optionals) {
    const code = cleanText(row.ProdReference);
    if (!code || !products.has(code)) {
      checks.add("variants without a product", sku);
      continue;
    }
    byModel.set(code, [...(byModel.get(code) ?? []), [sku, row]]);
  }
  for (const code of products.keys()) if (!byModel.has(code)) checks.add("products without variants, left out", code);
  return byModel;
}

// A model's German texts, read by the rule of the English ones
function germanTexts(products: Row[], optionals: Row[], checks: Checks): Map<string, ModelTexts> {
  const colours = new Map<string, Map<string, unknown>>();
  for (const row of optionals) {
    const code = cleanText(row.ProdReference);
    const sku = cleanText(row.Sku);
    if (!code || !sku) {
      checks.add("German optionals without ProdReference or Sku", sku ?? code ?? undefined);
      continue;
    }
    const ofModel = colours.get(code) ?? new Map<string, unknown>();
    if (ofModel.has(sku)) checks.add("German optionals with a repeated Sku", sku);
    else ofModel.set(sku, colourName(row));
    colours.set(code, ofModel);
  }
  const texts = new Map<string, ModelTexts>();
  for (const [code, row] of recordsByKey(products, "ProdReference", "German products", checks)) {
    texts.set(code, {
      name: row.Name, description: row.Description, material: row.Materials, path: categoryPath(row),
      colors: colours.get(code) ?? new Map(),
    });
  }
  return texts;
}

// Stops on a file read wrong: too many products left out, models without a name, description or category, variants
// without a price or stock, or flags that are not booleans (a renamed field reads as empty or false everywhere)
function stopOnThinFiles(products: number, models: ModelInput[], checks: Checks): void {
  const variants = models.flatMap((model) => model.variants);
  const without = (what: (model: ModelInput) => boolean) => models.filter(what).length;
  const missing: [string, number, number][] = [
    ["products left out", products - models.length, products],
    ["models without an English name", without((model) => !model.name[LANGUAGE]), models.length],
    ["models without an English description", without((model) => !model.description[LANGUAGE]), models.length],
    ["models without a category", without((model) => !model.category[LANGUAGE]), models.length],
    ["variants without a price", variants.filter((variant) => !variant.prices.length).length, variants.length],
    ["variants without stock", variants.filter((variant) => !variant.stock).length, variants.length],
    [`products with ${flagCheck(STOCKOUT)}`, checks.counts[flagCheck(STOCKOUT)] ?? 0, models.length],
    [`variants with ${flagCheck(NO_REPLENISHMENT)}`, checks.counts[flagCheck(NO_REPLENISHMENT)] ?? 0, variants.length],
  ];
  if (!models.length) throw new FeedError("stricker: no product has variants, a file changed its shape");
  for (const [what, count, total] of missing) {
    if (count > Math.max(MIN_MISSING_TO_STOP, MAX_MISSING_SHARE * total)) {
      throw new FeedError(`stricker: ${count} of ${total} ${what}, a file changed its shape or was cut`);
    }
  }
}

export function normalizeStricker(files: StrickerFiles): NormalizedCatalog {
  const checks = new Checks();
  const productRows = requiredRecords(files.products, "stricker products", checks);
  const optionalRows = requiredRecords(files.optionals, "stricker optionals", checks);
  const products = recordsByKey(productRows, "ProdReference", "products", checks);
  const optionals = recordsByKey(optionalRows, "Sku", "optionals", checks);
  const stock = recordsByKey(requiredRecords(files.stocks, "stricker stocks", checks), "Sku", "stock", checks);
  const germanOptionals = requiredRecords(files.optionalsDe, "stricker optionals de", checks);
  const joined: Joined = { stock, stockUpdatedAt: files.stockUpdatedAt, techniques: techniqueNames(optionalRows) };
  const byModel = variantsByModel(products, optionals, checks);
  const english = [...byModel].sort(([left], [right]) => compareCodes(left, right)).map(([code, rows]) => {
    const product = products.get(code);
    if (!product) throw new Error(`stricker model ${code} has no product`);
    return modelOf(product, code, rows.sort(([left], [right]) => compareCodes(left, right)), joined, checks);
  });
  stopOnThinFiles(products.size, english, checks);
  const german = germanTexts(requiredRecords(files.productsDe, "stricker products de", checks), germanOptionals, checks);
  const { models, warnings } = addGerman(english, german, checks);
  for (const sku of stock.keys()) if (!optionals.has(sku)) checks.add("stock records without a variant", sku);
  return {
    models,
    techniques: strickerTechniques(joined.techniques, techniqueNames(germanOptionals)),
    raw: [...rawRecords("products", products), ...rawRecords("optionals", optionals), ...rawRecords("stocks", stock)],
    fetched: {
      "products en": productRows.length, "products de": german.size, "optionals en": optionalRows.length,
      "optionals de": germanOptionals.length, stocks: stock.size, models: models.length,
    },
    checks: checks.counts,
    examples: checks.examples,
    warnings,
  };
}
