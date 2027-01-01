// The conditions of a query in words, for their ticks above the results (search/ExactConditions.tsx). Pure.
import type { ConditionKey, Conditions } from "./api";
import { printNames } from "./catalog-text";
import { materialName, suggestedPriceText } from "./text";
import type { Words } from "./words";

type Bound = string | undefined;

function boundsText({ t }: Words, min: Bound, max: Bound, unit: string): string {
  if (min !== undefined && max !== undefined) {
    return min === max ? t("parse.bounds.exact", { value: min, unit }) : t("parse.bounds.range", { min, max, unit });
  }
  return min === undefined ? t("parse.bounds.to", { max: max ?? "", unit }) : t("parse.bounds.from", { min, unit });
}

function rangeText(words: Words, range: { min: number | null; max: number | null } | null | undefined, unit: string): string {
  const bound = (value: number | null | undefined): Bound => (typeof value === "number" ? words.format.number(value) : undefined);
  return boundsText(words, bound(range?.min), bound(range?.max), unit);
}

function sizeText(words: Words, size: Conditions["sizeCm"]): string {
  const sides = (values: number[] = []): Bound => (values.length ? values.map((side) => words.format.number(side)).join(" × ") : undefined);
  return boundsText(words, sides(size?.min), sides(size?.max), words.t("parse.units.cm"));
}

// «600-650 мл», «нержавійна сталь», «ціна до 10,00 EUR»: a slash between materials or techniques, any of which will do
export function conditionName(words: Words, asked: Conditions, key: ConditionKey): string {
  const { t } = words;
  switch (key) {
    case "volumeMl": return rangeText(words, asked.volumeMl, t("parse.units.ml"));
    case "materials": return asked.materials.map((code) => materialName(words, code)).join(" / ");
    case "sizeCm": return sizeText(words, asked.sizeCm);
    case "printTechniques":
      return t("parse.print", { names: (asked.printTechniques ?? []).map((code) => printNames(words, [code])).join(" / ") });
    case "sheets": return rangeText(words, asked.sheets, t("parse.units.sheets"));
    case "gsm": return rangeText(words, asked.gsm, t("parse.units.gsm"));
    case "priceEur": return suggestedPriceText(words, { min: null, max: null, ...asked.priceEur, currency: "EUR" });
  }
}
