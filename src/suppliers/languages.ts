// A catalogue a supplier gives in one file per language (Midocean, Inspirion, Anda, Makito): the import reads the English
// file for the search vectors, the shared-category mapping and the shared parser (src/suppliers/specs.ts), and the German
// one beside it for the screen (owner's decision 2026-12-08, docs/decisions.md). The German texts join the English
// models by the model's code and each variant's SKU, read by the same rule as the English ones. The import writes the
// texts whole, so a German file that matches too few models stops it before it writes, as an empty feed does, rather
// than wipe the German texts stored: a failed German file stops the supplier's import as any feed of it does. Pure.
import { type Checks, hasLeftoverEntity } from "./checks.js";
import { FeedError } from "./errors.js";
import { cleanText, localized } from "./normalize.js";
import type { Localized, ModelInput, VariantInput } from "./types.js";

const GERMAN = "de";
const ENGLISH = "en";
// English models without German texts: 0 of 2766 at Midocean, 4 of 1254 at Inspirion (2026-12-08). Over the larger of
// the two limits the codes or the file are wrong; over the warning share the report says so
const MAX_MISSING_SHARE = 0.2;
const MIN_MISSING_TO_STOP = 20;
const WARN_MISSING_SHARE = 0.02;
// German descriptions the same as the English ones: 0 of 1250 at Inspirion (2026-12-08). Over half of them the file was
// not translated (a language the API ignored)
const MAX_UNTRANSLATED_SHARE = 0.5;
const MIN_COMPARED = 20;

// What one file says of a model, before it goes under its language: a supplier reads each language's file by one rule
export interface ModelTexts {
  name: unknown;
  description: unknown;
  material: unknown;
  path: string[];
  // Of each variant, by its SKU
  colors: ReadonlyMap<string, unknown>;
}

// The colour of each variant by its SKU; a repeated SKU keeps its first, as the English reading does
export function colorsBySku(variants: Record<string, unknown>[], skuField: string, colorField: string): Map<string, unknown> {
  const colors = new Map<string, unknown>();
  for (const variant of variants) {
    const sku = cleanText(variant[skuField]);
    if (sku && !colors.has(sku)) colors.set(sku, variant[colorField]);
  }
  return colors;
}

interface WithGerman {
  models: ModelInput[];
  warnings: string[];
}

function withGerman(texts: Localized, value: unknown): Localized {
  return { ...texts, ...localized({ [GERMAN]: value }) };
}

// A field the English has and the German lacks shows in English: counted, as the stored German of it goes
function countGap(texts: Localized, field: string, code: string, checks: Checks): void {
  if (texts[ENGLISH] !== undefined && texts[GERMAN] === undefined) checks.add(`models without a German ${field}`, code);
}

function variantsWithGerman(model: ModelInput, colors: ReadonlyMap<string, unknown>, checks: Checks): VariantInput[] {
  const skus = new Set(model.variants.map((variant) => variant.sku));
  for (const sku of colors.keys()) if (!skus.has(sku)) checks.add("German variants without an English one", sku);
  return model.variants.map((variant) => {
    const color = withGerman(variant.color, colors.get(variant.sku));
    if (color[ENGLISH] !== undefined && color[GERMAN] === undefined) checks.add("variants without a German colour", variant.sku);
    return { ...variant, color };
  });
}

// The German path only of as many levels as the English one: a level the German file leaves blank would cut it short
function categoryWithGerman(model: ModelInput, path: string[], checks: Checks): ModelInput["category"] {
  const english = model.category[ENGLISH];
  if (!path.length) {
    if (english?.length) checks.add("models without a German category path", model.code);
    return model.category;
  }
  if (english && english.length !== path.length) {
    checks.add("models whose German category path has another length than the English one", model.code);
    return model.category;
  }
  return { ...model.category, [GERMAN]: path };
}

function modelWithGerman(model: ModelInput, texts: ModelTexts, checks: Checks): ModelInput {
  const name = withGerman(model.name, texts.name);
  const description = withGerman(model.description, texts.description);
  const material = withGerman(model.material, texts.material);
  countGap(name, "name", model.code, checks);
  countGap(description, "description", model.code, checks);
  countGap(material, "material", model.code, checks);
  if ([name, description, material].some((text) => hasLeftoverEntity({ [GERMAN]: text[GERMAN] ?? "" }))) {
    checks.add("models with an HTML entity left in a German text", model.code);
  }
  return {
    ...model, name, description, material, category: categoryWithGerman(model, texts.path, checks),
    variants: variantsWithGerman(model, texts.colors, checks),
  };
}

// Stops on a German file of wrong codes, a cut or an untranslated one; warns of a few models more without German
function checkCoverage(models: ModelInput[], missing: number, checks: Checks): string[] {
  if (missing > Math.max(MIN_MISSING_TO_STOP, MAX_MISSING_SHARE * models.length)) {
    throw new FeedError(`German texts: ${missing} of ${models.length} models have none, wrong codes or a cut file`);
  }
  const compared = models.filter((model) => model.description[ENGLISH] && model.description[GERMAN]);
  const same = compared.filter((model) => model.description[ENGLISH] === model.description[GERMAN]);
  same.forEach((model) => checks.add("models whose German description is the English one", model.code));
  if (compared.length >= MIN_COMPARED && same.length > MAX_UNTRANSLATED_SHARE * compared.length) {
    throw new FeedError(`German texts: ${same.length} of ${compared.length} descriptions are the English ones, the file is not German`);
  }
  return missing > WARN_MISSING_SHARE * models.length ? [`${missing} of ${models.length} models have no German texts`] : [];
}

// A model the German file lacks keeps its English texts and is counted, as is a German record with no English model:
// the screen shows the English then (src/catalog/shown-texts.ts)
export function addGerman(models: ModelInput[], german: ReadonlyMap<string, ModelTexts>, checks: Checks): WithGerman {
  const codes = new Set(models.map((model) => model.code));
  for (const code of german.keys()) if (!codes.has(code)) checks.add("German records without an English model", code);
  let missing = 0;
  const merged = models.map((model) => {
    const texts = german.get(model.code);
    if (texts) return modelWithGerman(model, texts, checks);
    missing += 1;
    checks.add("models without German texts", model.code);
    return model;
  });
  return { models: merged, warnings: checkCoverage(merged, missing, checks) };
}
