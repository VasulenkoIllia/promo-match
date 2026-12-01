// The English beside a competitor's German texts, at its import (src/competitors/translate.ts): the translations the
// cache has, and those of the texts new to it when the run may pay for them. A translation is kept by the hash of the
// German text (prisma/schema.prisma, TextTranslation), so the next night writes the same English with no call, and a
// text the run could not translate stays German until a later one does.
import type { PrismaClient } from "../generated/prisma/client.js";
import { jsonParam } from "../import/write.js";
import { sha256 } from "../search/query-readings.js";
import type { CatalogSnapshot, Localized } from "../suppliers/types.js";
import { LANGUAGE } from "./normalize.js";
import {
  batchesOfTexts, batchPriceUsd, emptyTranslateCounts, type SourceText, TARGET_LANGUAGE, TRANSLATE_MODEL,
  type TranslateCounts, type Translator,
} from "./translate.js";

// Hashes per read, translations per write
const READ_BATCH = 5_000;
const WRITE_BATCH = 1_000;
const USD_DIGITS = 2;

// The German texts the search reads in English, each distinct one once: a model's name, description and material, and
// its variants' colours
export function textsOf(snapshot: CatalogSnapshot): SourceText[] {
  const texts = new Map<string, SourceText>();
  const add = (localized: Localized, kind: SourceText["kind"]) => {
    const text = localized[LANGUAGE];
    if (!text || localized[TARGET_LANGUAGE]) return;
    const key = sha256(text);
    if (!texts.has(key)) texts.set(key, { sha256: key, text, kind });
  };
  for (const model of snapshot.models) {
    add(model.name, "name");
    add(model.description, "description");
    add(model.material, "material");
    for (const variant of model.variants) add(variant.color, "colour");
  }
  return [...texts.values()];
}

// The snapshot with the English beside each German text a translation is known for
export function withTranslations(snapshot: CatalogSnapshot, translations: ReadonlyMap<string, string>): CatalogSnapshot {
  const english = (localized: Localized): Localized => {
    const text = localized[LANGUAGE];
    const found = text && !localized[TARGET_LANGUAGE] ? translations.get(sha256(text)) : undefined;
    return found ? { ...localized, [TARGET_LANGUAGE]: found } : localized;
  };
  return {
    ...snapshot,
    models: snapshot.models.map((model) => ({
      ...model, name: english(model.name), description: english(model.description), material: english(model.material),
      variants: model.variants.map((variant) => ({ ...variant, color: english(variant.color) })),
    })),
  };
}

export async function readCachedTranslations(db: PrismaClient, hashes: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let start = 0; start < hashes.length; start += READ_BATCH) {
    const rows = await db.$queryRaw<{ sha256: string; text: string }[]>`
      SELECT source_sha256 AS sha256, text FROM text_translation
      WHERE language = ${TARGET_LANGUAGE} AND source_sha256 = ANY(${hashes.slice(start, start + READ_BATCH)}::text[])`;
    for (const row of rows) found.set(row.sha256, row.text);
  }
  return found;
}

// A translation another run kept first stays: the same text reads the same
export async function keepTranslations(db: PrismaClient, translations: ReadonlyMap<string, string>): Promise<void> {
  const rows = [...translations].map(([hash, text]) => ({ source_sha256: hash, text }));
  for (let start = 0; start < rows.length; start += WRITE_BATCH) {
    await db.$executeRaw`
      INSERT INTO text_translation (source_sha256, language, text, translate_model)
      SELECT x.source_sha256, ${TARGET_LANGUAGE}, x.text, ${TRANSLATE_MODEL}
      FROM jsonb_to_recordset(${jsonParam(rows.slice(start, start + WRITE_BATCH))}::jsonb) AS x(source_sha256 text, text text)
      ON CONFLICT (source_sha256, language) DO NOTHING`;
  }
}

export interface TranslationCounts extends TranslateCounts {
  // Distinct German texts of the snapshot, those the cache had, and those still German after the run
  texts: number;
  cached: number;
  left: number;
}

export interface SnapshotTranslation {
  // undefined: the run translates nothing new (a dry run, or offReason says why), the cache still serves
  translator: Translator | undefined;
  offReason: string;
  isDryRun: boolean;
  log: (line: string) => void;
  signal: AbortSignal;
  // Before each paid call: the import's lease renewed
  beforeCall?: () => Promise<void>;
}

export function emptyTranslationCounts(): TranslationCounts {
  return { ...emptyTranslateCounts(), texts: 0, cached: 0, left: 0 };
}

function usd(value: number): string {
  return `$${value.toFixed(USD_DIGITS)}`;
}

// counts: filled as the calls are paid, so a run stopped halfway still has what it paid (src/import/run.ts)
export async function translateSnapshot(db: PrismaClient, code: string, snapshot: CatalogSnapshot,
  options: SnapshotTranslation, counts: TranslationCounts = emptyTranslationCounts()):
  Promise<{ snapshot: CatalogSnapshot; counts: TranslationCounts }> {
  const { log, translator } = options;
  const texts = textsOf(snapshot);
  const cached = await readCachedTranslations(db, texts.map((text) => text.sha256));
  const missing = texts.filter((text) => !cached.has(text.sha256));
  // left: all still German until the calls say otherwise, so a run stopped halfway does not say none is left
  Object.assign(counts, { texts: texts.length, cached: cached.size, left: missing.length });
  let found = new Map<string, string>();
  if (missing.length && options.isDryRun) {
    const priceUsd = batchesOfTexts(missing).reduce((sum, batch) => sum + batchPriceUsd(batch), 0);
    log(`${code}: ${missing.length} texts to translate, up to ${usd(priceUsd)} at list prices`);
  } else if (missing.length && !translator) {
    log(`${code}: ${missing.length} texts stay German: ${options.offReason}`);
  } else if (missing.length && translator) {
    found = await translator.translate(missing, counts, options.signal, options.beforeCall, (batch) => keepTranslations(db, batch));
  }
  counts.left = missing.length - found.size;
  log(`${code}: texts in English ${cached.size + found.size} of ${texts.length} (kept before ${cached.size},`
    + ` translated now ${found.size} in ${counts.calls} calls for ${usd(counts.spentUsd)}, left German ${counts.left})`);
  if (counts.stopped !== undefined) log(`${code}: translating stopped: ${counts.stopped}`);
  for (const example of counts.examples) log(`${code}:   ${example}`);
  return { snapshot: withTranslations(snapshot, new Map([...cached, ...found])), counts };
}
