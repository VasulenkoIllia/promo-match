import { describe, expect, it } from "vitest";
import { buildNameIndex, descriptionLimitOf, nameHits, type NameRow, textWords, withNameHits } from "./name-match.js";
import { type FusedModel, tieOrder } from "./rank.js";

const MUG_TEXT = "A thermo mug for coffee";
// Models 1-3: names of one brand word each; 4-10 common mugs, whose descriptions make «mug» and «thermo» common words
const rows: NameRow[] = [
  { modelId: 1, names: ["Bavary Tasse", "Bavary mug"], descriptions: [MUG_TEXT, null] },
  { modelId: 2, names: [null, "Lumbar thermo mug"], descriptions: [MUG_TEXT, null] },
  { modelId: 3, names: ["Ewa Tasse", "Ewa mug"], descriptions: [MUG_TEXT, "Eine Tasse"] },
  ...[4, 5, 6, 7, 8, 9, 10].map((modelId) => ({ modelId, names: [null, `Thermo mug ${modelId}`], descriptions: [MUG_TEXT, null] })),
];
const index = await buildNameIndex(rows);

describe("textWords", () => {
  it("keeps the words of 3 letters or more in lower case, each once", () => {
    expect(textWords("Bavary MUG 350 ml, bavary")).toEqual(["bavary", "mug"]);
    expect(textWords("Kühlakku PRO100 V2")).toEqual(["kühlakku", "pro100"]);
  });
});

describe("descriptionLimitOf", () => {
  it("is 5 for the catalogue of today and grows with it", () => {
    expect([100, 17_865, 35_000, 350_000].map(descriptionLimitOf)).toEqual([5, 5, 10, 100]);
  });
});

describe("buildNameIndex", () => {
  it("lets others work while it reads a big catalogue, and reads all of it", async () => {
    let served = 0;
    const others = setInterval(() => { served += 1; }, 0);
    const many = Array.from({ length: 20_000 }, (_, modelId) => ({ modelId, names: [`Mug bavary${modelId}`], descriptions: [MUG_TEXT] }));
    const built = await buildNameIndex(many);
    clearInterval(others);
    expect(served).toBeGreaterThan(1);
    expect(built.wordsOf.size).toBe(20_000);
    expect(built.descriptionCounts.get("mug")).toBe(20_000);
  });
});

describe("nameHits", () => {
  it("finds the model by its brand word with or without the words of its name", () => {
    for (const text of ["Bavary mug", "bavary", "Bavary Tasse 350 ml", "кружка Bavary чорна"]) expect(nameHits(index, text)).toEqual([1]);
  });

  it("lets a name lack one word of a text of several, not the rare one", () => {
    expect(nameHits(index, "Bavary thermo mug")).toEqual([1]);
    expect(nameHits(index, "Bavary Lumbar mug")).toEqual([]);
  });

  it("finds nothing by common words, words of no name or a code", () => {
    for (const text of ["thermo mug", "blue mug", "чашка", "AB1234 mug"]) expect(nameHits(index, text)).toEqual([]);
  });

  it("leaves a code to the code match", async () => {
    const coded = await buildNameIndex([...rows, { modelId: 11, names: ["Kit ABC123"], descriptions: [] }]);
    expect(nameHits(coded, "ABC123")).toEqual([]);
    expect(nameHits(coded, "ABC123-04 Kit")).toEqual([11]);
    expect(nameHits(await buildNameIndex([...rows, { modelId: 11, names: ["Klm bag"], descriptions: [] }]), "KLM-2204")).toEqual([]);
    expect(nameHits(coded, "kit")).toEqual([11]);
  });

  it("finds nothing when the rare words name more than 3 models", async () => {
    const line = await buildNameIndex([...rows, ...[11, 12, 13].map((modelId) => ({ modelId, names: [`Bavary set ${modelId}`], descriptions: [] }))]);
    expect(nameHits(line, "bavary")).toEqual([]);
    expect(nameHits(line, "Bavary Tasse")).toEqual([1]);
  });

  it("takes a word as common once the descriptions hold it", async () => {
    const told = await buildNameIndex([...rows, ...[11, 12, 13, 14, 15].map((modelId) => ({ modelId, names: ["Cup"], descriptions: ["Not Bavary"] }))]);
    expect(nameHits(told, "bavary")).toEqual([]);
  });
});

describe("withNameHits", () => {
  const model = (modelId: number): FusedModel => ({ modelId, score: 1 / modelId, lists: { "text-text": { rank: modelId, similarity: 0.5 } }, photos: [] });
  const fused = [1, 2, 3, 4].map(model);

  it("puts the models named first in the order of the lists, those the lists missed after them", () => {
    const missed = [9, 8].toSorted((left, right) => tieOrder(left) - tieOrder(right));
    expect(withNameHits(fused, [9, 3, 8, 2]).map((each) => each.modelId)).toEqual([2, 3, ...missed, 1, 4]);
    expect(withNameHits(fused, [9]).find((each) => each.modelId === 9)).toEqual({ modelId: 9, score: 0, lists: {}, photos: [] });
  });

  it("keeps the ranking when no name matched", () => {
    expect(withNameHits(fused, [])).toBe(fused);
  });
});
