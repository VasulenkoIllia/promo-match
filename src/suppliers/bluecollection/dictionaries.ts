// What Blue Collection writes in Polish only: colours, countries and print techniques. Pure.
import { printFacts, type PrintFact, type PrintRule } from "../printing.js";

// The 27 colours of color_product in the whole catalogue (public XML, 2026-11-04). English in the words of the
// supplier's own English colour list where it has one. German, which the screen shows (owner's decision 2026-12-08):
// as Axpol, a Polish supplier too, writes the same Polish word in its German feed (18 words); barwny, bordowy,
// naturalny, oliwkowy, przezroczysty and zielony jasny as most other suppliers write the English word in theirs;
// seledynowy, szampański and zielony butelkowy, which no supplier gives, in their German names.
export const COLOURS: Readonly<Record<string, { en: string; de: string }>> = {
  "barwny": { en: "colourful", de: "mehrfarbig" },
  "beżowy": { en: "beige", de: "beige" },
  "biały": { en: "white", de: "weiß" },
  "błękitny": { en: "light blue", de: "himmelblau" },
  "bordowy": { en: "burgundy", de: "burgund" },
  "brązowy": { en: "brown", de: "braun" },
  "czarny": { en: "black", de: "schwarz" },
  "czerwony": { en: "red", de: "rot" },
  "fioletowy": { en: "violet", de: "violett" },
  "grafitowy": { en: "graphite", de: "graphit" },
  "granatowy": { en: "navy blue", de: "dunkelblau" },
  "naturalny": { en: "natural", de: "natur" },
  "niebieski": { en: "blue", de: "blau" },
  "oliwkowy": { en: "olive", de: "olivgrün" },
  "pomarańczowy": { en: "orange", de: "orange" },
  "przezroczysty": { en: "transparent", de: "transparent" },
  "różowy": { en: "pink", de: "rosa" },
  "seledynowy": { en: "celadon", de: "seladongrün" },
  "srebrny": { en: "silver", de: "silber" },
  "szampański": { en: "champagne", de: "champagner" },
  "szary": { en: "grey", de: "grau" },
  "turkusowy": { en: "turquoise", de: "türkis" },
  "zielony": { en: "green", de: "grün" },
  "zielony butelkowy": { en: "bottle green", de: "flaschengrün" },
  "zielony jasny": { en: "light green", de: "hellgrün" },
  "złoty": { en: "gold", de: "gold" },
  "żółty": { en: "yellow", de: "gelb" },
};

// country_origin of the whole catalogue (2026-11-04) as ISO 3166 codes, as the other suppliers give it
export const COUNTRIES: Readonly<Record<string, string>> = { chiny: "CN", polska: "PL", indie: "IN" };

// The technique names of the marking text: "Tampodruk(60.00x50.00)(Przód),Sitodruk(...)(...)". Transfers go first:
// "Sitodruk Transfer" is a transfer, the order matters.
const NAME_RULES: readonly PrintRule[] = [
  [/transfer|^dtf$/i, ["transfer"]],
  [/^tampodruk/i, ["pad"]],
  [/^sitodruk/i, ["screen"]],
  [/^grawer/i, ["laser"]],
  [/^tłocz/i, ["embossing"]],
  [/^uv|cyfrow/i, ["digital"]],
  [/^doming/i, ["doming"]],
  [/^haft/i, ["embroidery"]],
  [/^sublimac/i, ["sublimation"]],
];

// The first letter of a marking option's code, by the names the public marking file gives the same codes ("Tampondruck
// N2", "Prägung T1", "Siebdruck Transfer F1", new_marking_data_de.xml, 2026-11-04). The text above is empty in 900 of
// 1129 models, the options are not.
const CODE_RULES: readonly PrintRule[] = [
  [/^N/, ["pad"]],
  [/^G/, ["laser"]],
  [/^U/, ["digital"]],
  [/^C/, ["transfer"]],
  [/^F/, ["transfer"]],
  [/^S/, ["screen"]],
  [/^T/, ["embossing"]],
  [/^D/, ["doming"]],
  [/^B/, ["sublimation"]],
];

// A comma between the brackets is part of a size or a place, not a new technique
const TECHNIQUE_SEPARATOR = /,(?![^(]*\))/;

export function markingNames(text: string): string[] {
  return text.split(TECHNIQUE_SEPARATOR).map((part) => part.replace(/\(.*$/, "").trim()).filter(Boolean);
}

// From the marking texts and the option codes together
export function bluecollectionPrintTechniques(texts: string[], optionCodes: string[]): PrintFact[] {
  return [...new Set([...printFacts(texts.flatMap(markingNames), NAME_RULES), ...printFacts(optionCodes, CODE_RULES)])].sort();
}
