// Which of a site's kinds of printing is the one a comparison asks for (docs/integrations.md, «Порівняння цін»): by what
// the collection service reads in the site's own words, never by a guess. Where the words do not tell, the answer is
// null, and the screen says so rather than show the price of another printing. Pure.
import type { GridAxis, GridCell, GridVariant, PrintFacts } from "../competitors/price-grid.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";

const PRINT_AXES: readonly string[] = ["print_option", "print_method", "print_colors"];
const POSITION_AXIS = "print_position";
// A site may call an engraving "1-farbig" too: it is no printing in one colour
const INKLESS_METHODS: readonly string[] = ["engraving", "embroidery", "embossing", "debossing"];
const DIGITAL_METHOD = "digital_print";
// Fewer are spot colours
const FULL_COLOR_COLORS = 4;

// true, false, or null: the site does not tell
type Answer = boolean | null;

const QUESTIONS: Record<ComparisonPrinting, (facts: PrintFacts) => Answer> = {
  none({ isUnprinted, colors, isFullColor, method }) {
    if (isUnprinted !== null) return isUnprinted;
    if (colors !== null) return colors === 0;
    return isFullColor === true || method !== null ? false : null;
  },
  one_color({ colors, isFullColor, method }) {
    if (method !== null && INKLESS_METHODS.includes(method)) return false;
    if (colors !== null) return colors === 1;
    return isFullColor === true ? false : null;
  },
  // A digital printing is one in full colour also where the site does not write the words (owner's decision 2026-12-29)
  full_color({ colors, isFullColor, method }) {
    if (method !== null && INKLESS_METHODS.includes(method)) return false;
    if (isFullColor === true) return true;
    if (colors !== null && colors < FULL_COLOR_COLORS) return false;
    // Before the site's no: competitor-g calls no printing of a counted number of colours a full one
    return method === DIGITAL_METHOD ? true : isFullColor;
  },
  engraving({ colors, isFullColor, method }) {
    if (method !== null) return method === "engraving";
    return colors !== null || isFullColor === true ? false : null;
  },
};

export type GridAxes = { axis: GridAxis; variants: ReadonlyMap<string, GridVariant> }[];

export function indexedAxes(axes: GridAxis[]): GridAxes {
  return axes.map((axis) => ({ axis, variants: new Map(axis.variants.map((variant) => [variant.key, variant])) }));
}

const UNTOLD: PrintFacts = { isUnprinted: null, colors: null, isFullColor: null, method: null };

// What the site says of each printing of a cell, the technique and the colours of one together; a jumper printed on the
// chest and the back has two
function printsOf({ variant }: GridCell, axes: GridAxes): PrintFacts[] {
  const prints = new Map<string, PrintFacts>();
  for (const { axis, variants } of axes) {
    const key = variant[axis.key];
    if (key === undefined || !PRINT_AXES.includes(axis.type)) continue;
    const id = axis.group ?? axis.key;
    const before = prints.get(id) ?? UNTOLD;
    const facts = variants.get(key)?.print ?? UNTOLD;
    prints.set(id, {
      isUnprinted: before.isUnprinted ?? facts.isUnprinted, colors: before.colors ?? facts.colors,
      isFullColor: before.isFullColor ?? facts.isFullColor, method: before.method ?? facts.method,
    });
  }
  return [...prints.values()];
}

// Whether a cell is of the printing asked for; undefined: it names no printing, as a reason for the whole product does.
// A second printing the site tells of makes it another one; a second choice it does not tell of ("keine Auswahl") stays,
// and the screen names it beside the price
export function isOfPrinting(printing: ComparisonPrinting, cell: GridCell, axes: GridAxes): Answer | undefined {
  const prints = printsOf(cell, axes);
  if (!prints.length) return undefined;
  const unprinted = prints.map((facts) => QUESTIONS.none(facts));
  if (printing === "none") return unprinted.includes(false) ? false : unprinted.includes(null) ? null : true;
  const told = prints.filter((_facts, index) => unprinted[index] === false);
  const [only] = told;
  if (only) return told.length === 1 ? QUESTIONS[printing](only) : false;
  return unprinted.includes(null) ? null : false;
}

function labelsOf({ variant }: GridCell, axes: GridAxes, types: readonly string[]): string[] {
  return axes.flatMap(({ axis, variants }) => {
    const key = variant[axis.key];
    return key === undefined || !types.includes(axis.type) ? [] : [variants.get(key)?.label ?? key];
  });
}

// The site's own names of a cell's printing and of its place
export const printLabels = (cell: GridCell, axes: GridAxes): string[] => labelsOf(cell, axes, PRINT_AXES);
export const placeLabels = (cell: GridCell, axes: GridAxes): string[] => labelsOf(cell, axes, [POSITION_AXIS]);

// The sizes of the places of a cell the site gives one for
export function placeAreas({ variant }: GridCell, axes: GridAxes): number[][] {
  return axes.flatMap(({ axis, variants }) => {
    const key = variant[axis.key];
    const area = key === undefined || axis.type !== POSITION_AXIS ? null : variants.get(key)?.areaMm;
    return area ? [area] : [];
  });
}

// The site's names of what a cell is of beside its printing: the article, the colour, the material, a surcharge
export function choiceLabels({ variant }: GridCell, axes: GridAxes): string[] {
  return axes.flatMap(({ axis, variants }) => {
    const key = variant[axis.key];
    return key === undefined || axis.type === POSITION_AXIS || PRINT_AXES.includes(axis.type) ? [] : [variants.get(key)?.label ?? key];
  });
}
