import { beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { CollectedPrice, ComparisonOffer, RunPrice } from "./comparisons-api";
import {
  collectedNoteText, comparisonErrorText, dailyNoteText, differenceText, noPriceText, noPrintPriceText, offerTermsText, partText, printNamesText,
  rowErrorOf, runPriceText, runTotalText, stepQuantityText,
} from "./comparison-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
beforeAll(async () => {
  uk = await wordsIn("uk");
});

const price = (changes: Partial<RunPrice> = {}): RunPrice => ({ kind: "price", amount: "1.2900", currency: "EUR", isLowest: false, ...changes });
// Intl groups the thousands with a no-break space
const plain = (text: string | null) => text?.replaceAll(/\s/g, " ") ?? null;

describe("runPriceText", () => {
  it("says a price, and «від» where the variants differ", () => {
    expect(runPriceText(uk, price())).toBe("1,29 EUR");
    expect(runPriceText(uk, price({ amount: "0.4275", isLowest: true }))).toBe("від 0,4275 EUR");
  });
});

describe("differenceText", () => {
  it("signs the difference both ways and leaves nothing without a sign but zero", () => {
    expect(differenceText(uk, price({ difference: { amount: "0.4300", percent: 53 } }))).toBe("+0,43 EUR (+53%) до закупівлі");
    expect(differenceText(uk, price({ difference: { amount: "-0.2000", percent: -17 } }))).toBe("-0,20 EUR (-17%) до закупівлі");
    expect(differenceText(uk, price({ difference: { amount: "0.0000", percent: 0 } }))).toBe("0,00 EUR (0%) до закупівлі");
  });

  it("is absent where the price holds more than the goods", () => {
    expect(differenceText(uk, price())).toBeNull();
  });
});

describe("noPriceText", () => {
  it("says why a quantity has no price", () => {
    expect(noPriceText(uk, { kind: "no-price" })).toBe("Без ціни");
    expect(plain(noPriceText(uk, { kind: "minimum", quantity: 1000 }))).toBe("Мінімум 1 000 шт.");
    expect(noPriceText(uk, { kind: "maximum", quantity: 500 })).toBe("Не більше 500 шт.");
    expect(noPriceText(uk, { kind: "increment", minimum: 50, increment: 25 })).toBe("Від 50 шт., далі по 25 шт.");
    expect(noPriceText(uk, { kind: "own-steps", quantities: [100, 250], isAll: true })).toBe("Ціна є лише для 100, 250 шт.");
    expect(noPriceText(uk, { kind: "own-steps", quantities: [100, 250], isAll: false })).toBe("Найближчі тиражі з ціною: 100, 250 шт.");
  });
});

describe("noPrintPriceText", () => {
  it("tells a price never collected from one the site does not give, by the printing asked for", () => {
    expect(noPrintPriceText(uk, { kind: "not-collected" }, "none")).toBe("Без друку ще не збирали");
    expect(noPrintPriceText(uk, { kind: "not-collected" }, "one_color")).toBe("Ціну з друком ще не збирали");
    expect(noPrintPriceText(uk, { kind: "print-absent" }, "none")).toBe("Ціни без друку сайт не дає");
    expect(noPrintPriceText(uk, { kind: "print-not-collected", isLeftOut: true }, "one_color"))
      .toBe("У товару більше варіантів, ніж збирається за раз, цього друку серед зібраних немає");
    expect(noPrintPriceText(uk, { kind: "print-absent" }, "engraving")).toBe("Такого друку для цього товару на сайті немає");
    expect(noPrintPriceText(uk, { kind: "quantity-not-collected", quantities: [100, 500], isAll: true }, "one_color")).toBe("Зібрано лише для 100, 500 шт.");
    expect(noPrintPriceText(uk, { kind: "site-reason", reason: "below_minimum" }, "one_color")).toBe("менше мінімуму сайту");
    expect(noPrintPriceText(uk, { kind: "site-reason", reason: "of a newer service" }, "one_color")).toBe("без ціни");
  });

  it("names the printings that do not tell, the first of many", () => {
    expect(noPrintPriceText(uk, { kind: "print-unnamed", prints: ["Siebdruck"] }, "one_color")).toBe("Скільки кольорів у друку, сайт не каже");
    expect(printNamesText(uk, ["Siebdruck"])).toEqual({ names: "Siebdruck", more: null });
    expect(printNamesText(uk, ["A", "B", "C", "D", "E"])).toEqual({ names: "A; B; C", more: "і ще 2" });
    expect(noPrintPriceText(uk, { kind: "print-unnamed", prints: [] }, "engraving")).toBe("Цін за видами друку сайт не дає");
  });
});

describe("a collected price", () => {
  const collected = (changes: Partial<CollectedPrice> = {}): CollectedPrice => ({
    kind: "collected", amount: "2.52", currency: "EUR", isLowest: true, total: "1630.00", parts: [], prints: [], isDeliveryIncluded: false,
    isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt: "2026-12-29T10:00:00.000Z", ...changes,
  });

  it("says the sum of the run and each part per piece, a site's own line without words of ours", () => {
    expect(plain(runTotalText(uk, collected(), 1000))).toBe("1 630,00 EUR за 1 000 шт.");
    expect(partText(uk, { kind: "print-setup", name: null, amount: "0.448" })).toEqual({ name: "друк з підготовкою", amount: "0,448" });
    expect(partText(uk, { kind: "other", name: "Handling", amount: "-0.05" })).toEqual({ name: null, amount: "-0,05" });
  });

  it("notes the delivery, the VAT and a collection that is not whole", () => {
    expect(collectedNoteText(uk, collected())).toBe("зібрано 29.12.2026");
    expect(collectedNoteText(uk, collected({ isDeliveryIncluded: true, isVatIncluded: true, isComplete: false, isNarrow: true })))
      .toBe("доставка вже в ціні, з ПДВ, збір неповний, звірте із сайтом, не всі види друку, зібрано 29.12.2026");
  });
});

describe("offerTermsText", () => {
  const offer = (changes: Partial<ComparisonOffer>) => ({ priceTerms: null, isDeliveryIncluded: false, ...changes }) as ComparisonOffer;

  it("says what the price holds, the delivery once", () => {
    expect(offerTermsText(uk, offer({ priceTerms: "unprinted-net" }))).toBe("без друку");
    expect(offerTermsText(uk, offer({ priceTerms: "page-quantity", isDeliveryIncluded: true })))
      .toBe("з друком, обраним на сторінці, доставка вже в ціні");
    expect(offerTermsText(uk, offer({ priceTerms: "all-in", isDeliveryIncluded: true }))).toBe("з друком, підготовкою й доставкою");
    expect(offerTermsText(uk, offer({}))).toBeNull();
  });
});

describe("comparisonErrorText", () => {
  it("names a full comparison and leaves an unknown status to its number", () => {
    expect(comparisonErrorText({ kind: "status", status: 409, detail: "full" }).message(uk)).toContain("25 товарів");
    expect(comparisonErrorText({ kind: "status", status: 418, detail: "x" }).message(uk)).toContain("418");
  });

  it("says of a change in one row that it is the row that is full or stands twice", () => {
    const full = new ApiError({ kind: "status", status: 409, detail: "full" });
    expect(rowErrorOf(full, "offerFull").message(uk)).toContain("20 товарів");
    expect(rowErrorOf(full, "rowTwice").message(uk)).toContain("свій рядок");
    expect(rowErrorOf(new ApiError({ kind: "status", status: 418, detail: "x" }), "offerFull").message(uk)).toContain("418");
  });
});

describe("the daily price of a card", () => {
  it("says what it holds and when it was collected", () => {
    const daily = { priceTerms: "unprinted-net" as const, isDeliveryIncluded: true, isOwnSteps: false, limit: null, steps: [] };
    expect(dailyNoteText(uk, daily, null)).toBe("За штуку без ПДВ · без друку, доставка вже в ціні");
    expect(dailyNoteText(uk, { ...daily, priceTerms: "all-in" }, "2026-12-29T03:00:00.000Z"))
      .toMatch(/^За штуку без ПДВ · з друком, підготовкою й доставкою · зібрано .*2026/);
    expect(dailyNoteText(uk, { ...daily, priceTerms: null, isDeliveryIncluded: false }, null)).toBe("За штуку без ПДВ");
  });

  it("tells a quantity that has a price alone from a step that holds from it up", () => {
    expect(stepQuantityText(uk, 25, false)).toBe("від 25 шт.");
    expect(plain(stepQuantityText(uk, 2500, true))).toBe("2 500 шт.");
  });
});
