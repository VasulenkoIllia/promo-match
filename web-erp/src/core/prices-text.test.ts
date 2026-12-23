import { beforeAll, describe, expect, it } from "vitest";
import type { CollectedPrices, PriceOrder } from "./prices-api";
import {
  askedText, collectedText, failureText, incompleteText, priceFailureText, progressPercent, progressText, reasonText, siteAmountText,
} from "./prices-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
beforeAll(async () => {
  uk = await wordsIn("uk");
});

const ORDER: PriceOrder = {
  phase: "collecting", done: 48, expected: 120, isExpectedFinal: false, estimatedFinishAt: "2026-12-23T10:09:10Z", waiting: null,
  asked: { quantities: [300, 1500], isSiteQuantities: false, printOptions: ["1 Farbe"] }, createdAt: "2026-12-23T10:00:00Z",
};
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

describe("progressPercent", () => {
  it("is nothing before a number is known and never whole before the end", () => {
    expect(progressPercent({ done: 0, expected: 0 })).toBeNull();
    expect(progressPercent({ done: 48, expected: 120 })).toBe(40);
    expect(progressPercent({ done: 120, expected: 120 })).toBe(99);
    expect(progressPercent({ done: 130, expected: 120 })).toBe(99);
  });
});

describe("progressText", () => {
  it("says how many prices are in and until when, about while the number may change", () => {
    expect(progressText(uk, ORDER)).toBe("Зібрано 48 з приблизно 120 цін. Орієнтовно до 12:09.");
    expect(progressText(uk, { ...ORDER, isExpectedFinal: true, estimatedFinishAt: null })).toBe("Зібрано 48 з 120 цін.");
    const of = (expected: number) => progressText(uk, { ...ORDER, done: 1, expected, isExpectedFinal: true, estimatedFinishAt: null });
    expect([1, 2, 5, 11, 21, 22, 121].map(of).map((text) => text.replace("Зібрано 1 з ", ""))).toEqual([
      "1 ціни.", "2 цін.", "5 цін.", "11 цін.", "21 ціни.", "22 цін.", "121 ціни.",
    ]);
    expect(progressText(uk, { ...ORDER, done: 0, expected: 0, estimatedFinishAt: null })).toBe("Читаю сторінку товару.");
  });

  it("says what the order waits for", () => {
    const waiting = (reason: string, resumeAfter: string | null = null) =>
      progressText(uk, { ...ORDER, phase: "queued", estimatedFinishAt: null, waiting: { reason, resumeAfter } });
    expect(waiting("queue")).toBe("У черзі, попереду інші товари.");
    expect(waiting("worker")).toBe("Чекає вільного збирача.");
    expect(waiting("cooldown", "2026-12-23T10:30:00Z")).toBe("Сайт просить паузу, збір продовжиться після 12:30.");
    expect(waiting("cooldown")).toBe("Сайт просить паузу.");
    expect(waiting("a newer reason")).toBe("Збір у черзі.");
    expect(progressText(uk, { ...ORDER, phase: "silent", estimatedFinishAt: null })).toMatch(/не вдається дізнатися/);
  });
});

describe("the scope", () => {
  it("names what was asked for", () => {
    expect(plain(askedText(uk, ORDER.asked))).toBe("тиражі 300, 1 500 шт; друк 1 Farbe");
    expect(askedText(uk, { quantities: [], isSiteQuantities: true, printOptions: [] })).toBe("усі тиражі сайту; усі види друку");
    expect(askedText(uk, { quantities: [300], isSiteQuantities: true, printOptions: [] })).toBe("усі тиражі сайту і 300 шт; усі види друку");
  });

  it("names one quantity as one", () => {
    expect(askedText(uk, { quantities: [66], isSiteQuantities: false, printOptions: ["2 Farben"] })).toBe("тираж 66 шт; друк 2 Farben");
  });

  it("dates the prices by what the snapshot holds, not by what was asked", () => {
    const prices = {
      collectedAt: "2026-12-23T12:05:00Z", scope: { quantities: [], isSiteQuantities: true, variants: [] },
    } as unknown as CollectedPrices;
    expect(collectedText(uk, prices)).toBe("Зібрано 23.12.2026, 14:05: усі тиражі сайту; усі види друку.");
  });
});

describe("the words of a price", () => {
  it("shows the site's decimal exactly", () => {
    expect(plain(siteAmountText(uk, "2.40", "EUR"))).toBe("2,40 EUR");
    expect(plain(siteAmountText(uk, "0.1234", "EUR"))).toBe("0,1234 EUR");
    expect(plain(siteAmountText(uk, "12345678901234567.89", "EUR"))).toBe("12 345 678 901 234 567,89 EUR");
  });

  it("says cells are marked only when some are", () => {
    const table = (...cells: CollectedPrices["table"]["rows"][number]["cells"]) => ({ quantities: [66], rows: [{ labels: ["2 Farben"], repeat: 1, cells }] });
    const price = { unitPrice: "5.74", total: "378.84" };
    expect(incompleteText(uk, { isComplete: true, table: table(price) })).toBeNull();
    expect(incompleteText(uk, { isComplete: false, table: table(price, { reason: "failed" }) })).toMatch(/клітинки позначено/);
    for (const cells of [[price], [price, null, { reason: "not_at_quantity" }]]) {
      expect(incompleteText(uk, { isComplete: false, table: table(...cells) })).toMatch(/Кінцева перевірка збору не пройшла/);
    }
  });

  it("has general words for a reason or a failure it does not know", () => {
    expect(reasonText(uk, "not_at_quantity")).toBe("немає на цьому тиражі");
    expect(reasonText(uk, "sold_out")).toBe("без ціни");
    expect(priceFailureText(uk, "product_gone")).toBe("Цього товару на сайті конкурента вже немає.");
    expect(priceFailureText(uk, "a_newer_code")).toBe("Зібрати ціни не вдалося.");
  });

  it("dates a failure, as it stays until prices come", () => {
    expect(failureText(uk, { code: "product_gone", finishedAt: "2026-12-23T12:05:00Z" }))
      .toBe("Останній збір (23.12.2026, 14:05) закінчився без цін. Цього товару на сайті конкурента вже немає.");
  });
});
