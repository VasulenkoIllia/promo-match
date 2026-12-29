import { beforeAll, describe, expect, it } from "vitest";
import type { ComparisonOffer, RunPrice } from "./comparisons-api";
import { comparisonErrorText, differenceText, noPriceText, offerTermsText, runPriceText } from "./comparison-text";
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
});
