import { describe, expect, it } from "vitest";
import { CODE_DEFAULT_SETTINGS } from "./settings.js";
import { type JournalSearch, qualityByVariant, qualityLines } from "./settings-quality.js";

const decides = { ...CODE_DEFAULT_SETTINGS, photoOrder: "photo-decides" };
const row = (settings: unknown, firstExactRank: number | null, grades = 3, hasText = false): JournalSearch =>
  ({ settings, hasPhoto: true, hasText, grades, firstExactRank, isComplete: null, hasLeftOutList: false });
// A search the journal marked: complete, stopped short, or without a list
const marked = (isComplete: boolean, hasLeftOutList: boolean, grades: number): JournalSearch =>
  ({ ...row(decides, grades ? 1 : null, grades), isComplete, hasLeftOutList });

describe("qualityByVariant", () => {
  const variants = qualityByVariant([
    row(CODE_DEFAULT_SETTINGS, 1), row(CODE_DEFAULT_SETTINGS, 4, 3, true), row(CODE_DEFAULT_SETTINGS, null, 0),
    row(decides, 1), row(decides, 2), row(decides, 12), row({ ...decides, removedSwitch: true }, null),
  ]);

  it("groups the searches by their settings, a key a release does not know aside, the most graded first", () => {
    expect(variants.map((variant) => variant.changed)).toEqual([["photoOrder"], []]);
  });

  it("counts where the first exact model stood in the graded searches", () => {
    expect(variants[0]?.places.all).toEqual({ searches: 4, graded: 4, first: 1, topFew: 2, topMany: 2, below: 1, noExact: 1 });
    expect(variants[1]?.places.all).toEqual({ searches: 3, graded: 2, first: 1, topFew: 1, topMany: 2, below: 0, noExact: 0 });
    expect(variants[1]?.places["photo-text"]).toMatchObject({ graded: 1, topMany: 1, first: 0 });
  });

  it("prints a variant by its changed settings and each kind of search it had", () => {
    const lines = qualityLines(variants);
    expect(lines[0]).toBe("variant 1: photoOrder photo-decides");
    expect(lines[1]).toBe("  all: 4 graded of 4 searches; the first exact first 1 (25%), in the top 3 2 (50%), in the top 10 2 (50%), below 1, no exact 1");
    expect(lines).toContain("variant 2: the code's defaults");
    expect(lines.filter((line) => line.startsWith("  text:"))).toEqual([]);
  });

  it("says the searches of before the mark are not known to be complete or not", () => {
    expect(variants[0]?.incomplete).toEqual({ marked: 0, incomplete: 0, incompleteGraded: 0, leftOut: 0, leftOutGraded: 0 });
    expect(qualityLines(variants).filter((line) => line.startsWith("  incomplete answers:")))
      .toEqual(Array(2).fill("  incomplete answers: not known, the searches are of before the mark"));
  });
});

describe("a row of before the name match", () => {
  it("reads as a search without it, and stands apart from the searches with it", () => {
    const before = Object.fromEntries(Object.entries(CODE_DEFAULT_SETTINGS).filter(([key]) => key !== "isNameMatch"));
    const variants = qualityByVariant([row(before, 1), row(CODE_DEFAULT_SETTINGS, 1), row(CODE_DEFAULT_SETTINGS, 2)]);
    expect(variants.map((variant) => [variant.changed, variant.settings.isNameMatch])).toEqual([[[], true], [["isNameMatch"], false]]);
  });
});

describe("the incomplete answers of a variant", () => {
  const searches = [
    row(decides, 1), marked(true, false, 3), marked(true, false, 0), marked(false, false, 2), marked(false, false, 0),
    marked(false, true, 1), marked(false, true, 0),
    // A row that names a list left out is incomplete whatever its is_complete says
    marked(true, true, 1),
  ];
  const [variant] = qualityByVariant(searches);

  it("counts those that stopped short or went without a list among the marked searches, graded or not", () => {
    expect(variant?.incomplete).toEqual({ marked: 7, incomplete: 5, incompleteGraded: 3, leftOut: 3, leftOutGraded: 2 });
    expect(qualityLines(variant ? [variant] : []).at(-1))
      .toBe("  incomplete answers: 5 of 7 marked searches, 3 of them graded; without a list 3, 2 of them graded");
  });

  it("leaves the places as they are: an incomplete answer counts as any other", () => {
    const places = qualityByVariant(searches.map((search) => ({ ...search, isComplete: null, hasLeftOutList: false })))[0]?.places;
    expect(variant?.places).toEqual(places);
    expect(variant?.places.all).toMatchObject({ searches: 8, graded: 5, first: 5 });
  });
});
