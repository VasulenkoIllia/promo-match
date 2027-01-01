// A pen to be laser engraved is no laser pointer. The prompt keeps a print technique out of the phrase, and a reading
// leaves its words in about every second time: by «aluminium pen with laser engraving» three or four of the first ten
// were laser pointers, none without those words. Only of a pen: a power bank's texts name their engraving, and without
// the words the catalogue confirmed a laser for 2 of its first ten against 9 (measured 2027-01-01, docs/integrations.md,
// «Техніка друку»). The technique itself stays a condition of the product. Pure.
import type { PrintTechnique } from "../suppliers/printing.js";

const LASER: PrintTechnique = "laser";
// A pen drive is a USB stick, and a case, box or holder is no pen either
const PEN = /\b(?:ball|fountain|felt-tip )?pens?\b(?![\s-]?(?:drive|case|box|holder|pouch|stand|cup)(?:s|es)?\b)|\b(?:ballpoint|rollerball)s?\b/i;
// With the words that lead to it: «, suitable for laser engraving», «with a laser-engraved logo». A laser pointer stays
const LASER_ENGRAVING = new RegExp([
  String.raw`,?\s*(?:\b(?:and|or)\s+)?(?:\b(?:suitable|ideal)\s+)?(?:\b(?:for|with|by|to be)\s+)?`,
  String.raw`(?:\b(?:a|an|the|your|custom|personali[sz]ed|individual|rotary|circular|360°?)\s+)*`,
  String.raw`\blaser[\s-]?(?:engrav(?:ing|ed|able)|etch(?:ing|ed)|mark(?:ing|ed))\b(?:\s+logo)?`,
].join(""), "gi");
const EMPTY_BRACKETS = /\s*\(\s*\)/g;
const LOOSE_ENDS = /^[\s,]+|[\s,]+$/g;

// techniques: the product's as the model gave them, not checked yet
export function penPhrase(phrase: string, techniques: unknown): string {
  if (!Array.isArray(techniques) || !techniques.includes(LASER) || !PEN.test(phrase)) return phrase;
  return phrase.replace(LASER_ENGRAVING, "").replace(EMPTY_BRACKETS, "").replace(LOOSE_ENDS, "") || phrase;
}
