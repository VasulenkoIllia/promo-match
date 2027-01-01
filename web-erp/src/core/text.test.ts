import { beforeAll, describe, expect, it } from "vitest";
import type { FeatureCheck } from "./api";
import {
  confidenceText, conditionText, featureCheckText, matchedCodeText, moreFiltersText, onlinePriceText, onlineSpansText,
  ownLinkedText, ownOptionText,
  ownProductErrorText, priceSpanText, priceText, resultsSummaryText, searchErrorText, stockText, suggestedPriceText,
} from "./text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

// Intl puts no-break spaces between digit groups and before units
function plain(value: string): string {
  return value.replaceAll(/\s/g, " ");
}

let uk: Words;
let en: Words;
beforeAll(async () => {
  [uk, en] = await Promise.all([wordsIn("uk"), wordsIn("en")]);
});

describe("searchErrorText", () => {
  it("explains each status the search answers in plain words and keeps the server's detail apart", () => {
    for (const status of [400, 403, 413, 422, 429, 502, 503, 504]) {
      const error = searchErrorText({ kind: "status", status, detail: "the image is empty" });
      expect(error.message(uk)).not.toMatch(/\d{3}/);
      expect(error.message(en)).not.toMatch(/\d{3}/);
      expect(error.detail).toBe("the image is empty");
    }
  });

  it("names any other status the server explains", () => {
    expect(searchErrorText({ kind: "status", status: 500, detail: "Internal Server Error" }).message(uk)).toContain("500");
  });

  it("reads a 5xx without the server's { error } as the server not reachable, like a network failure", () => {
    const unreachable = searchErrorText({ kind: "network" });
    expect(searchErrorText({ kind: "status", status: 502, detail: null })).toEqual(unreachable);
    expect(searchErrorText({ kind: "status", status: 500, detail: null })).toEqual(unreachable);
    expect(searchErrorText({ kind: "status", status: 404, detail: null }).message(uk)).not.toBe(unreachable.message(uk));
  });

  it("shows a manager no hint meant for whoever runs the server, nor a model the screen does not offer", () => {
    expect(searchErrorText({ kind: "network" }).detail).toBeNull();
    expect(searchErrorText({ kind: "status", status: 503, detail: null }).detail).toBeNull();
    expect(searchErrorText({ kind: "status", status: 503, detail: "x" }).message(uk)).not.toMatch(/іншу модель/);
  });

  it("says it in the language the interface has when it is shown", () => {
    const error = searchErrorText({ kind: "timeout" });
    expect(error.message(uk)).toBe("Не дочекався відповіді сервера. Спробуйте ще раз.");
    expect(error.message(en)).toBe("The server took too long to answer. Try again.");
  });
});

describe("onlinePriceText", () => {
  const price = (amount: string, online: string | null) => ({
    amount, currency: "EUR", minQuantity: 100, ...(online === null ? {} : { online: { percent: 3, amount: online } }),
  });

  it("says the price of an order placed online with its percent, without the quantity of the line above", () => {
    expect(plain(onlinePriceText(uk, price("5.05", "4.90")) ?? "")).toBe("4,90 EUR зі знижкою 3% за онлайн-замовлення");
    expect(plain(onlinePriceText(en, price("5.05", "4.90")) ?? "")).toBe("4.90 EUR with 3% off for ordering online");
  });

  it("says nothing of a price without the discount", () => {
    expect(onlinePriceText(uk, price("5.05", null))).toBeNull();
    expect(onlinePriceText(uk, null)).toBeNull();
    expect(onlineSpansText(uk, [price("5.05", null), null])).toBeNull();
  });

  it("spans the variants' prices, as the line above does", () => {
    expect(plain(onlineSpansText(uk, [price("5.00", "4.85"), price("6.00", "5.82"), null]) ?? ""))
      .toContain("5,82 EUR зі знижкою 3% за онлайн-замовлення");
    expect(plain(onlineSpansText(uk, [price("5.00", "4.85"), price("5.00", "4.85")]) ?? ""))
      .toBe("4,85 EUR зі знижкою 3% за онлайн-замовлення");
  });
});

describe("featureCheckText", () => {
  const ok = (checked: number, fits: number, against: number): FeatureCheck =>
    ({ status: "ok", model: "claude", checked, fits, against });
  const unavailable = (reason: string): FeatureCheck =>
    ({ status: "unavailable", model: "claude", reason, message: "x" }) as FeatureCheck;

  it("says how many of the first results Claude checked have every feature and how many are something else", () => {
    expect(plain(featureCheckText(uk, [ok(48, 12, 9)]) ?? "")).toBe("Claude перевірив ознаки перших 48: 12 мають усі, 9 інший товар чи не те.");
    expect(plain(featureCheckText(uk, [ok(10, 1, 0)]) ?? "")).toBe("Claude перевірив ознаки перших 10: 1 має усі, 0 інший товар чи не те.");
    expect(plain(featureCheckText(uk, [ok(48, 21, 0)]) ?? "")).toBe("Claude перевірив ознаки перших 48: 21 має усі, 0 інший товар чи не те.");
    expect(plain(featureCheckText(en, [ok(10, 1, 0)]) ?? ""))
      .toBe("Claude checked the features of the first 10: 1 has them all, 0 another product or not a match.");
  });

  it("sums the products of the query checked, and says why one was not", () => {
    expect(plain(featureCheckText(uk, [ok(30, 2, 1), ok(18, 3, 2), unavailable("timed-out")]) ?? ""))
      .toBe("Claude перевірив ознаки перших 48: 5 мають усі, 3 інший товар чи не те. Ознаки не перевірено: Claude не відповів вчасно.");
  });

  it("explains a reason in the parse note's words, shows one it does not know as it is, and nothing for no check", () => {
    expect(featureCheckText(uk, [unavailable("budget-spent")])).toBe("Ознаки не перевірено: денний ліміт Claude вичерпано.");
    expect(featureCheckText(uk, [unavailable("overloaded")])).toBe("Ознаки не перевірено: overloaded.");
    expect(featureCheckText(en, [unavailable("budget-spent")])).toBe("Features not checked: the daily Claude limit is used up.");
    expect(featureCheckText(uk, [])).toBeNull();
  });
});

describe("prices", () => {
  it("shows a single price or a span in the supplier's currency", () => {
    const fromOne = { min: 1, max: 1 };
    expect(plain(priceSpanText(uk, { currency: "PLN", min: 1.5, max: 1.5, quantity: fromOne }))).toBe("1,50 PLN");
    expect(plain(priceSpanText(uk, { currency: "EUR", min: 0.125, max: 1234.5, quantity: fromOne })))
      .toBe("від 0,125 до 1 234,50 EUR");
    expect(plain(priceText(uk, { amount: "12.3400", currency: "PLN", minQuantity: 1 }))).toBe("12,34 PLN");
    expect(priceText(uk, { amount: "n/a", currency: "PLN", minQuantity: 1 })).toBe("n/a PLN");
  });

  it("writes the amounts by the interface's language, never one locale for all", () => {
    expect(priceSpanText(en, { currency: "EUR", min: 0.125, max: 1234.5, quantity: { min: 1, max: 1 } }))
      .toBe("from 0.125 to 1,234.50 EUR");
    expect(priceText(en, { amount: "1.5000", currency: "EUR", minQuantity: 250 })).toBe("1.50 EUR, from 250 pcs");
  });

  it("says from how many pieces a price holds when the price list starts above one", () => {
    expect(plain(priceSpanText(uk, { currency: "EUR", min: 1.5, max: 2, quantity: { min: 50, max: 50 } })))
      .toBe("від 1,50 до 2,00 EUR, від 50 шт.");
    expect(plain(priceSpanText(uk, { currency: "EUR", min: 1.5, max: 1.5, quantity: { min: 25, max: 1000 } })))
      .toBe("1,50 EUR, від 25 до 1 000 шт.");
    expect(plain(priceSpanText(uk, { currency: "EUR", min: 1.5, max: 1.5, quantity: { min: 1, max: 50 } })))
      .toBe("1,50 EUR, від 1 до 50 шт.");
    expect(plain(priceText(uk, { amount: "1.5000", currency: "EUR", minQuantity: 250 }))).toBe("1,50 EUR, від 250 шт.");
  });

  it("with a run size says only a supplier's minimum above it", () => {
    const span = (min: number, max: number) => ({ currency: "EUR", min: 1.5, max: 1.5, quantity: { min, max } });
    expect(plain(priceSpanText(uk, span(1, 500), 500))).toBe("1,50 EUR");
    expect(plain(priceSpanText(uk, span(50, 50), 25))).toBe("1,50 EUR, мін. 50 шт.");
    expect(plain(priceSpanText(uk, span(50, 100), 25))).toBe("1,50 EUR, мін. від 50 до 100 шт.");
    expect(plain(priceSpanText(uk, span(1, 50), 25))).toBe("1,50 EUR, у частини варіантів мін. до 50 шт.");
    expect(plain(priceText(uk, { amount: "1.5000", currency: "EUR", minQuantity: 500 }, 1000))).toBe("1,50 EUR");
    expect(plain(priceText(uk, { amount: "1.5000", currency: "EUR", minQuantity: 250 }, 100))).toBe("1,50 EUR, мін. 250 шт.");
  });

  it("reads the price the query names", () => {
    expect(plain(suggestedPriceText(uk, { min: null, max: 100, currency: "UAH" }))).toBe("ціна до 100,00 UAH");
    expect(plain(suggestedPriceText(uk, { min: 50, max: null, currency: null }))).toBe("ціна від 50,00");
    expect(plain(suggestedPriceText(uk, { min: 50, max: 80, currency: "EUR" }))).toBe("ціна від 50,00 до 80,00 EUR");
    expect(suggestedPriceText(en, { min: 50, max: 80, currency: "EUR" })).toBe("price from 50.00 to 80.00 EUR");
  });
});

describe("results summary", () => {
  it("agrees the count with its noun", () => {
    expect(plain(resultsSummaryText(uk, 1, 1250))).toBe("1 модель за 1,3 с.");
    expect(plain(resultsSummaryText(uk, 3, 900))).toBe("3 моделі за 0,9 с.");
    expect(plain(resultsSummaryText(uk, 24, 400))).toBe("24 моделі за 0,4 с.");
    expect(plain(resultsSummaryText(uk, 25, 400))).toBe("25 моделей за 0,4 с.");
    expect(plain(resultsSummaryText(uk, 11, 400))).toBe("11 моделей за 0,4 с.");
    expect(plain(resultsSummaryText(uk, 21, 400))).toBe("21 модель за 0,4 с.");
    expect(plain(resultsSummaryText(uk, 0, 400))).toBe("0 моделей за 0,4 с.");
  });

  it("agrees the count with its noun in each language for 1, 2, 5, 11, 21, 22, 25 and 101", () => {
    const counts = [1, 2, 5, 11, 21, 22, 25, 101];
    expect(counts.map((count) => plain(resultsSummaryText(uk, count, 400)).split(" за ")[0])).toEqual([
      "1 модель", "2 моделі", "5 моделей", "11 моделей", "21 модель", "22 моделі", "25 моделей", "101 модель",
    ]);
    expect(counts.map((count) => resultsSummaryText(en, count, 400).split(" in ")[0])).toEqual([
      "1 model", "2 models", "5 models", "11 models", "21 models", "22 models", "25 models", "101 models",
    ]);
    expect(counts.map((count) => en.t("results.variants", { count }))).toEqual([
      "1 variant", "2 variants", "5 variants", "11 variants", "21 variants", "22 variants", "25 variants", "101 variants",
    ]);
    expect(counts.map((count) => uk.t("results.variants", { count }))).toEqual([
      "1 варіант", "2 варіанти", "5 варіантів", "11 варіантів", "21 варіант", "22 варіанти", "25 варіантів", "101 варіант",
    ]);
    expect(resultsSummaryText(en, 1, 1250)).toBe("1 model in 1.3 s.");
  });

  it("says nothing of what a search cost: the admin's «Витрати» page has it with the markup", () => {
    expect(plain(resultsSummaryText(uk, 24, 400))).not.toMatch(/[$]|прайс|оплат/);
  });

  it("gives the confidence as a percent and a word", () => {
    expect(confidenceText(uk, 85, "high")).toBe("Впевненість 85%, висока");
    expect(confidenceText(uk, 60, "medium")).toBe("Впевненість 60%, середня");
    expect(confidenceText(uk, 5, "low")).toBe("Впевненість 5%, низька");
    expect(confidenceText(en, 60, "medium")).toBe("Confidence 60%, medium");
  });

  it("names each condition with one of the four words", () => {
    expect(conditionText(uk, "volumeMl", "fits")).toBe("Об'єм: підходить");
    expect(conditionText(uk, "volumeMl", "near")).toBe("Об'єм: близько");
    expect(conditionText(uk, "materials", "unknown")).toBe("Матеріал: не перевірено");
    expect(conditionText(uk, "sizeCm", "against")).toBe("Розмір: не підходить");
    expect(conditionText(uk, "printTechniques", "unknown")).toBe("Друк: не перевірено");
    expect(conditionText(uk, "sheets", "fits")).toBe("Аркуші: підходить");
    expect(conditionText(uk, "gsm", "against")).toBe("Щільність: не підходить");
    expect(conditionText(uk, "priceEur", "fits")).toBe("Ціна: підходить");
    expect(conditionText(en, "sizeCm", "against")).toBe("Size: does not fit");
  });

  it("says when the stock is short of some variants", () => {
    expect(plain(stockText(uk, 15, true))).toBe("Залишок: 15 шт., не для всіх варіантів");
    expect(plain(stockText(uk, 1500, false))).toBe("Залишок: 1 500 шт.");
    expect(stockText(en, 1500, false)).toBe("Stock: 1,500 pcs");
  });

  it("says a code several suppliers have, and nothing more of a code one has", () => {
    expect(matchedCodeText(uk, "5246", null, 2)).toBe("Збіг за артикулом 5246, код є в 2 товарів");
    expect(matchedCodeText(uk, "V2233-03", "black", 1)).toBe("Збіг за артикулом V2233-03, колір black");
    expect(matchedCodeText(en, "5246", null, 2)).toBe("Code match 5246, the code is at 2 products");
  });
});

describe("the filters' words", () => {
  it("names the suppliers the minimum stock filter leaves out", () => {
    expect(uk.t("filters.minStockNoData", { names: ["Easy Gifts", "Macma"].join(", ") }))
      .toBe("Без даних про залишок: Easy Gifts, Macma. З цим фільтром їхніх товарів не буде.");
  });

  it("says on the folded «Додатково» how many of its fields hold a choice and whether one is wrong", () => {
    expect(moreFiltersText(uk, 0, false)).toBe("Додатково");
    expect(moreFiltersText(uk, 2, false)).toBe("Додатково (задано: 2)");
    expect(moreFiltersText(uk, 1, true)).toBe("Додатково (задано: 1, є помилка)");
    expect(moreFiltersText(en, 2, false)).toBe("More (2 set)");
  });
});

describe("ownProductErrorText", () => {
  it("explains a taken name in its own words alone", () => {
    const taken = ownProductErrorText({ kind: "status", status: 409, detail: "another own product has this name or code" });
    expect(taken.message(uk)).toBe("Свій товар з такою назвою чи артикулом уже є, можливо, в архіві.");
    expect(taken.detail).toBeNull();
    expect(ownProductErrorText({ kind: "status", status: 404, detail: "x" }).message(uk)).toBe("Не знайшов цей товар чи модель.");
    expect(ownProductErrorText({ kind: "status", status: 418, detail: null }).message(uk)).toContain("418");
  });

  it("keeps the server's line only where the words do not name the whole reason", () => {
    const detailOf = (status: number) => ownProductErrorText({ kind: "status", status, detail: "x" }).detail;
    expect([404, 409, 504].map(detailOf)).toEqual([null, null, null]);
    expect([400, 403, 418, 500].map(detailOf)).toEqual(["x", "x", "x", "x"]);
  });

  it("does not speak of the search's photo, filters or budget", () => {
    for (const status of [400, 403, 404, 429]) {
      expect(ownProductErrorText({ kind: "status", status, detail: null }).message(uk)).not.toMatch(/фото|фільтр|ліміт|Пошук/i);
    }
  });

  it("reads a server that does not answer the same as the search does", () => {
    expect(ownProductErrorText({ kind: "network" })).toEqual(searchErrorText({ kind: "network" }));
    expect(ownProductErrorText({ kind: "status", status: 502, detail: null })).toEqual(searchErrorText({ kind: "network" }));
  });
});

describe("the limit of searches", () => {
  it("says how long to wait, and tells it from the daily budget", () => {
    expect(searchErrorText({ kind: "limited", retryAfterSeconds: 40 }).message(uk)).toBe("Забагато пошуків за хвилину. Спробуйте за 40 с.");
    expect(searchErrorText({ kind: "status", status: 429, detail: null }).message(uk)).toContain("Денний ліміт");
    expect(searchErrorText({ kind: "limited", retryAfterSeconds: 40 }).message(en)).toBe("Too many searches in a minute. Try again in 40 s.");
  });
});

describe("the own products' words", () => {
  const product = { id: 1, name: "Кружка", code: null };

  it("names an own product with its code and how the model is linked to it already", () => {
    expect(ownOptionText(uk, product, undefined)).toBe("Кружка");
    expect(ownOptionText(uk, { ...product, code: "K-1" }, undefined)).toBe("Кружка (K-1)");
    expect(ownOptionText(uk, { ...product, code: "K-1" }, "analog")).toBe("Кружка (K-1), уже: аналог");
    expect(ownOptionText(uk, product, "same")).toBe("Кружка, уже: той самий");
    expect(ownOptionText(en, product, "same")).toBe("Кружка, already: same");
  });

  it("marks a card with the type and the product", () => {
    expect(ownLinkedText(uk, "same", "Кружка")).toBe("Той самий: Кружка");
    expect(ownLinkedText(uk, "analog", "Кружка")).toBe("Аналог: Кружка");
    expect(ownLinkedText(en, "analog", "Mug")).toBe("Analogue: Mug");
  });

  it("names each card's link button by its model, keeping the button's own words", () => {
    expect(uk.t("ownLink.linkModel", { name: "Mug" })).toBe(`${uk.t("ownLink.linkOpen")}: Mug`);
    expect(en.t("ownLink.linkModel", { name: "Mug" })).toBe(`${en.t("ownLink.linkOpen")}: Mug`);
  });
});
