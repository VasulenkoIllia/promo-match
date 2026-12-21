// Printing of a Stricker variant (docs/integrations.md, «Stricker Webservice»): the optionals give up to eight print
// locations, each with its technique codes (TableCodes, "LSR2, PDP5") and their names in the same order
// (CustomizationTypes, "Laser, Pad Printing"). The shared list reads the English names, so a new code with a known name
// needs no change here. Pure.
import type { Checks } from "../checks.js";
import { cleanText, localized } from "../normalize.js";
import { printFacts, type PrintFact, type PrintRule } from "../printing.js";
import type { PrintTechniqueInput } from "../types.js";

const LOCATIONS = 8;
const LIST_SEPARATOR = ",";
// The fields of a location ("TableCodes3", "Location2Image"): read into the printing or kept in the raw record only
export const LOCATION_FIELD = /^(?:Component|Location|ComposedLocation|Area|TableCodes|TableCodesOptions|MaxColors|CustomizationTypes|HandlingCosts)\d(?:Image)?$/;

// The English names of 2026-12-21; the first rule that matches wins, so the round ones come before their flat kind
const RULES: readonly PrintRule[] = [
  [/^rotary laser/i, ["laser", "wrap"]],
  [/^rotary screen/i, ["screen", "wrap"]],
  [/^cylindrical uv/i, ["digital", "wrap"]],
  // UV DTF stickers and the ceramic decals fired on (Firing - Low/High Temperature) are transfers
  [/transfer|uv dtf|^firing/i, ["transfer"]],
  [/laser/i, ["laser"]],
  // Textile Printing is screen printing on garments (Textildruck)
  [/screen|textile printing/i, ["screen"]],
  [/embroider/i, ["embroidery"]],
  [/^pad/i, ["pad"]],
  [/sublimation/i, ["sublimation"]],
  // Hot Stamping is Prägung on the German site
  [/hot stamping|emboss|deboss/i, ["embossing"]],
  [/doming/i, ["doming"]],
  // Printed apart and put on the product (a sticker, a sleeve), or a technique the list has not (sandblasting)
  [/^stickers?$|sleeve|sandblast/i, []],
  [/digital|direct to garment|^dtg/i, ["digital"]],
];

type Row = Record<string, unknown>;

function listOf(value: unknown): string[] {
  return (cleanText(value) ?? "").split(LIST_SEPARATOR).map((item) => cleanText(item)).filter((item) => item !== null);
}

interface PrintLocation {
  component: string | null;
  location: string | null;
  // "35 x 35", in mm
  area: string | null;
  codes: string[];
  names: string[];
  options: string[];
  maxColors: string[];
}

// A variant's locations; one whose codes and names do not pair up is counted and keeps its codes
export function printLocations(row: Row, sku: string, checks: Checks): PrintLocation[] {
  const locations: PrintLocation[] = [];
  for (let index = 1; index <= LOCATIONS; index += 1) {
    const codes = listOf(row[`TableCodes${index}`]);
    if (!codes.length) continue;
    const names = listOf(row[`CustomizationTypes${index}`]);
    if (names.length !== codes.length) checks.add("print locations whose codes and names do not pair up", sku);
    locations.push({
      component: cleanText(row[`Component${index}`]), location: cleanText(row[`Location${index}`]),
      area: cleanText(row[`Area${index}`]), codes, names: names.length === codes.length ? names : [],
      options: listOf(row[`TableCodesOptions${index}`]), maxColors: listOf(row[`MaxColors${index}`]),
    });
  }
  return locations;
}

// Each code with its name in the language of the rows (the English or the German optionals), from the first location
// whose codes and names pair up
export function techniqueNames(rows: Row[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of rows) {
    for (let index = 1; index <= LOCATIONS; index += 1) {
      const codes = listOf(row[`TableCodes${index}`]);
      const labels = listOf(row[`CustomizationTypes${index}`]);
      if (labels.length !== codes.length) continue;
      codes.forEach((code, position) => {
        const label = labels[position];
        if (label && !names.has(code)) names.set(code, label);
      });
    }
  }
  return names;
}

// Every code the variants use, with its English and German name
export function strickerTechniques(english: Map<string, string>, german: Map<string, string>): PrintTechniqueInput[] {
  return [...english.keys()].sort().map((code) => ({ code, name: localized({ en: english.get(code), de: german.get(code) }) }));
}

// The model's techniques on the shared list, by the English names of its variants' codes
export function strickerPrintTechniques(codes: string[], english: Map<string, string>): PrintFact[] {
  return printFacts(codes.map((code) => english.get(code) ?? ""), RULES);
}
