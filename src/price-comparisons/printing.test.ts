import { describe, expect, it } from "vitest";
import { axis, cell, gridAnswer } from "../competitors/price-fixture.js";
import { priceGrid } from "../competitors/price-grid.js";
import { indexedAxes, isOfPrinting } from "./printing.js";

// is_unprinted, print_colors, is_full_color, method_family: what the collection service reads in a site's word
type Word = [isUnprinted: boolean | null, colors: number | null, isFullColor: boolean | null, method: string | null];

const normalized = ([is_unprinted, print_colors, is_full_color, method_family]: Word) => ({ is_unprinted, print_colors, is_full_color, method_family });

// The answers for one printing by the word: without printing, one colour, full colour, engraving
function answersOf(word: Word) {
  const { axes, cells } = priceGrid(gridAnswer({
    axes: [axis("print_option", "Druck", [["x", "x"]], "print_option", normalized(word))], cells: [cell({ print_option: "x" }, 25, "1.00")],
  }));
  const [only] = cells;
  if (!only) throw new Error("the grid has a cell");
  return (["none", "one_color", "full_color", "engraving"] as const).map((printing) => isOfPrinting(printing, only, indexedAxes(axes)));
}

describe("isOfPrinting", () => {
  it.each<[string, Word, (boolean | null)[]]>([
    ["no printing", [true, 0, false, null], [true, false, false, false]],
    ["one colour", [false, 1, false, null], [false, true, false, false]],
    ["pad printing in one colour", [false, 1, false, "pad_print"], [false, true, false, false]],
    ["two colours", [false, 2, false, "pad_print"], [false, false, false, false]],
    ["full colour", [false, null, true, null], [false, false, true, false]],
    ["an engraving", [false, null, null, "engraving"], [false, false, false, true]],
    ["an engraving the site calls one-coloured", [false, 1, false, "engraving"], [false, false, false, true]],
    ["an embroidery", [false, null, null, "embroidery"], [false, false, false, false]],
    ["a digital printing", [false, null, null, "digital_print"], [false, null, true, false]],
    ["a digital printing in four colours", [false, 4, null, "digital_print"], [false, false, true, false]],
    ["a digital printing in four colours the site does not call full", [false, 4, false, "digital_print"], [false, false, true, false]],
    ["a digital printing in one colour", [false, 1, false, "digital_print"], [false, true, false, false]],
    // The four may be spot colours
    ["screen printing in four colours", [false, 4, null, "screen_print"], [false, false, null, false]],
    ["screen printing of no said colours", [false, null, null, "screen_print"], [false, null, null, false]],
    ["a printing of no said kind", [false, null, null, null], [false, null, null, null]],
    ["a word that does not tell even whether there is a printing", [null, null, null, null], [null, null, null, null]],
  ])("%s", (_name, word, answers) => {
    expect(answersOf(word)).toEqual(answers);
  });

  it("takes the technique and the colours of one printing together, and two printings apart", () => {
    const ONE: Word = [null, 1, false, null];
    const side = (key: string, group: string, words: [string, Word][]) => ({
      key, type: "print_colors", group, label: key,
      variants: words.map(([name, word]) => ({ key: name, label: name, normalized: normalized(word) })),
    });
    const { axes, cells } = priceGrid(gridAnswer({
      axes: [
        side("front", "print_1", [["one", ONE], ["-", [null, null, null, null]]]),
        side("back", "print_2", [["one", ONE], ["-", [null, null, null, null]]]),
        axis("print_method", "Technik", [["laser", "laser"]], "print_method", normalized([false, null, null, "engraving"])),
      ],
      cells: [
        cell({ front: "one", back: "-" }, 25, "1.00"), cell({ front: "one", back: "one" }, 25, "1.00"),
        cell({ front: "-", back: "-" }, 25, "1.00"), cell({ front: "one", print_method: "laser" }, 25, "1.00"), cell({}, 25, null),
      ],
    }));
    expect(cells.map((each) => isOfPrinting("one_color", each, indexedAxes(axes)))).toEqual([true, false, null, false, undefined]);
  });
});
