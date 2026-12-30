// A match by a name (docs/integrations.md, «Збіг за назвою»; owner's decision 2026-12-09, docs/decisions.md): a query
// often names the product by its model name («Bavary mug», «кружка Bavary»). The text vector of the model was the first of
// the texts for 47 of 50 such queries, yet the fusion with the text-to-photos list, which knows no names, and the index of
// the texts kept many out of the first ten (35 of 50 in it on the copy of prod; AP781260 past 100 on prod, 2026-12-08). So,
// as a code, a model whose name holds the query's words that the descriptions hardly use goes first: such a word names a
// brand or a model, not a kind of product, a colour or a material. Thresholds come from the catalogue, none names a source
// or a word. Pure: the reads are in src/search/name-match-store.ts.
import { setImmediate as othersTurn } from "node:timers/promises";
import { codeTokens } from "./codes.js";
import { type FusedModel, tieOrder } from "./rank.js";

// A word holds 3 letters in a row or more, with the digits beside them: "mug", "bavary", "pro100"; shorter ones (sizes,
// "of", "v2") name nothing
const WORD_LETTERS = /\p{L}{3}/u;
const WORD_SPLIT = /[^\p{L}\p{N}]+/u;
// A word of a name is rare when fewer descriptions than this hold it: 5 at 17 856 models of the suppliers (2026-12-09),
// growing with the catalogue (one in 3500 models), so a bigger catalogue does not turn its brands into common words. On 42
// names of 8 suppliers taken at random and 64 more held out, a word of a model or brand name was in under 5 descriptions,
// while «tasse», «bottle», «blue» are in hundreds.
const MIN_DESCRIPTION_LIMIT = 5;
const MODELS_PER_DESCRIPTION = 3500;
// The most models a text may name: past it the words name a line or a brand rather than a model («Subyard» names 96
// Anda models), and the vectors order them better than a match would. 3 kept every model the 106 names were taken from.
const MAX_NAME_HITS = 3;
// A word of the text past the rare ones the name may lack: «Bavary mug 350 ml» names «Bavary Tasse» in German as well
const MAX_MISSING_WORDS = 1;

// The models whose texts are read in one go, then the process serves the others: the names of 62 thousand models of the
// competitors take 0.9 s, several times that on the server, and every other request stood still for it (2026-12-30)
const MODELS_IN_ONE_GO = 500;

// What the index reads of a model: its names and descriptions in the languages the screen shows (src/catalog/shown-texts.ts)
export interface NameRow {
  modelId: number;
  names: (string | null)[];
  descriptions: (string | null)[];
}

export interface NameIndex {
  // The words of each model's names
  wordsOf: ReadonlyMap<number, ReadonlySet<string>>;
  // The models whose names hold a word
  modelsOf: ReadonlyMap<string, readonly number[]>;
  // How many descriptions hold each word of the names: of the others nothing is asked
  descriptionCounts: ReadonlyMap<string, number>;
  // A word of the names that fewer descriptions hold is rare
  descriptionLimit: number;
}

// The words of a text, each once, in lower case
export function textWords(text: string): string[] {
  const words = text.toLowerCase().normalize("NFKC").split(WORD_SPLIT).filter((word) => WORD_LETTERS.test(word));
  return [...new Set(words)];
}

export function descriptionLimitOf(modelCount: number): number {
  return Math.max(MIN_DESCRIPTION_LIMIT, Math.round(modelCount / MODELS_PER_DESCRIPTION));
}

async function forEachInTurns<T>(items: readonly T[], read: (item: T) => void): Promise<void> {
  for (const [index, item] of items.entries()) {
    if (index && index % MODELS_IN_ONE_GO === 0) await othersTurn();
    read(item);
  }
}

export async function buildNameIndex(rows: readonly NameRow[]): Promise<NameIndex> {
  const wordsOf = new Map<number, ReadonlySet<string>>();
  const modelsOf = new Map<string, number[]>();
  await forEachInTurns(rows, ({ modelId, names }) => {
    const words = new Set(names.flatMap((name) => (name ? textWords(name) : [])));
    if (!words.size) return;
    wordsOf.set(modelId, words);
    for (const word of words) {
      const models = modelsOf.get(word);
      if (models) models.push(modelId);
      else modelsOf.set(word, [modelId]);
    }
  });
  const descriptionCounts = new Map<string, number>();
  await forEachInTurns(rows, ({ descriptions }) => {
    const words = new Set(descriptions.flatMap((description) => (description ? textWords(description) : [])));
    for (const word of words) if (modelsOf.has(word)) descriptionCounts.set(word, (descriptionCounts.get(word) ?? 0) + 1);
  });
  return { wordsOf, modelsOf, descriptionCounts, descriptionLimit: descriptionLimitOf(rows.length) };
}

// The models the text names: their names hold every rare word of the text and every other word the names know, but
// MAX_MISSING_WORDS; none when the text has no rare word or names more than MAX_NAME_HITS models. Words no name holds
// («кружка», «чорна») and codes with their parts («KLM-2204», src/search/codes.ts finds those) are left out.
export function nameHits(index: NameIndex, text: string): number[] {
  const codes = new Set(codeTokens(text).flatMap(textWords));
  const words = textWords(text).filter((word) => !codes.has(word) && index.modelsOf.has(word));
  const rare = words.filter((word) => (index.descriptionCounts.get(word) ?? 0) < index.descriptionLimit);
  if (!rare.length) return [];
  const missing = words.length > 1 ? MAX_MISSING_WORDS : 0;
  const [fewest = []] = rare.map((word) => index.modelsOf.get(word) ?? []).toSorted((a, b) => a.length - b.length);
  const found = fewest.filter((modelId) => {
    const own = index.wordsOf.get(modelId) ?? new Set<string>();
    return rare.every((word) => own.has(word)) && words.filter((word) => !own.has(word)).length <= missing;
  });
  return found.length <= MAX_NAME_HITS ? found : [];
}

// The models a name named first, in the order the lists gave them, those the lists did not find after them by tieOrder;
// then the rest of the ranking. One the lists did not find has no list and shows its cover, as a code's.
export function withNameHits(fused: FusedModel[], modelIds: number[]): FusedModel[] {
  if (!modelIds.length) return fused;
  const named = new Set(modelIds);
  const found = fused.filter((model) => named.has(model.modelId));
  const foundIds = new Set(found.map((model) => model.modelId));
  const unfound = [...named].filter((modelId) => !foundIds.has(modelId)).toSorted((left, right) => tieOrder(left) - tieOrder(right))
    .map((modelId): FusedModel => ({ modelId, score: 0, lists: {}, photos: [] }));
  return [...found, ...unfound, ...fused.filter((model) => !named.has(model.modelId))];
}
