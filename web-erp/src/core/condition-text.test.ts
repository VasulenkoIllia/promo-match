import { beforeAll, describe, expect, it } from "vitest";
import type { Conditions } from "./api";
import { conditionName } from "./condition-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
let en: Words;
beforeAll(async () => {
  [uk, en] = await Promise.all([wordsIn("uk"), wordsIn("en")]);
});

const asked: Conditions = {
  volumeMl: { min: 600, max: 650 }, materials: ["stainless-steel", "tritan"], sizeCm: { min: [21, 14.8], max: [21, 14.8] },
  printTechniques: ["laser", "pad"], sheets: { min: 80, max: 80 }, gsm: { min: 140, max: null },
};

describe("conditionName", () => {
  it("names each condition as the query asks it", () => {
    expect(conditionName(uk, asked, "volumeMl")).toBe("600-650 мл");
    expect(conditionName(uk, asked, "materials")).toBe("нержавійна сталь / тритан");
    expect(conditionName(uk, asked, "sizeCm")).toBe("21 × 14,8 см");
    expect(conditionName(uk, asked, "printTechniques")).toBe("друк: лазерне гравірування / тамподрук");
    expect(conditionName(uk, asked, "sheets")).toBe("80 арк.");
    expect(conditionName(uk, asked, "gsm")).toBe("від 140 г/м²");
    expect(conditionName(en, asked, "gsm")).toBe("from 140 g/m²");
  });

  it("names a price as the cards write one", () => {
    const priced = (min: number | null, max: number | null) => conditionName(uk, { ...asked, priceEur: { min, max } }, "priceEur");
    expect(priced(null, 10)).toBe("ціна до 10,00 EUR");
    expect(priced(9, 11)).toBe("ціна від 9,00 до 11,00 EUR");
    expect(conditionName(en, { ...asked, priceEur: { min: 2.5, max: null } }, "priceEur")).toBe("price from 2.50 EUR");
  });

  it("names an upper bound alone, and a size by its sides", () => {
    expect(conditionName(uk, { ...asked, volumeMl: { min: null, max: 300 } }, "volumeMl")).toBe("до 300 мл");
    expect(conditionName(uk, { ...asked, sizeCm: { min: [], max: [15] } }, "sizeCm")).toBe("до 15 см");
    expect(conditionName(uk, { ...asked, sizeCm: { min: [8], max: [8.5] } }, "sizeCm")).toBe("8-8,5 см");
  });
});
