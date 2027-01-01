import { beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { OrderQuantity } from "./orders-api";
import { costText, moneyText, orderErrorOf, percentText, productLine, purchaseNote } from "./orders-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
beforeAll(async () => {
  uk = await wordsIn("uk");
});

const plain = (text: string) => text.replaceAll(/\s/g, " ");

describe("money", () => {
  it("shows a cost to the hundredth of a cent, a price in cents, a percent without padding", () => {
    expect(plain(costText(uk, "2.0345"))).toBe("2,0345 EUR");
    expect(plain(costText(uk, "1.5000", "PLN"))).toBe("1,50 PLN");
    expect(plain(moneyText(uk, "12345.60"))).toBe("12 345,60 EUR");
    expect([plain(percentText(uk, "19.00")), plain(percentText(uk, "2.50"))]).toEqual(["19 %", "2,5 %"]);
  });
});

describe("purchaseNote", () => {
  const readAt = "2026-12-31T10:00:00.000Z";
  const list = (price: { amount: string; currency: string } | null, minimum: number | null = null): OrderQuantity["list"] => ({ price, minimum, readAt });
  const note = (value: OrderQuantity["list"], isPurchaseTyped = false) => plain(purchaseNote(uk, { list: value, isPurchaseTyped }));

  it("says where the price is from", () => {
    expect(note(list({ amount: "1.5000", currency: "EUR" }))).toBe("З прайсу, 31.12.2026, 12:00.");
    expect(note(list({ amount: "1.5000", currency: "EUR" }), true)).toBe("Вписано вручну. У прайсі 1,50 EUR.");
    expect(note(list(null), true)).toBe("Вписано вручну.");
  });
  it("says why there is none", () => {
    expect(note(list({ amount: "1.5000", currency: "PLN" }))).toBe("У прайсі 1,50 PLN. Впишіть ціну в EUR.");
    expect(note(list(null, 50))).toBe("Прайс починається з 50 шт. Впишіть ціну.");
    expect(note(list(null))).toBe("У прайсі ціни немає. Впишіть її.");
    expect(note(null)).toBe("Впишіть ціну.");
  });
});

describe("productLine", () => {
  it("leaves out what is not there and an SKU that is the code", () => {
    expect(productLine({ supplierName: "Supplier", code: "T1", sku: "T1-01", color: "weiß", size: "L" })).toBe("Supplier · T1 · T1-01 · weiß, L");
    expect(productLine({ supplierName: "Supplier", code: "T1", sku: "T1", color: null, size: null })).toBe("Supplier · T1");
    expect(productLine({ supplierName: null, code: null, sku: null, color: null, size: null })).toBe("");
  });
});

describe("orderErrorOf", () => {
  const failed = (status: number, detail: string) => new ApiError({ kind: "status", status, detail });

  it("names a conflict by what was asked, without the server's own line", () => {
    const conflict = failed(409, "the product has this quantity already");
    expect(orderErrorOf(conflict, "quantityTwice").detail).toBeNull();
    expect(orderErrorOf(conflict, "quantityTwice").message(uk)).toBe("Така кількість у цього товару вже є.");
  });

  it("keeps the server's line where the words do not say what is wrong", () => {
    const full = orderErrorOf(failed(409, "a product has at most 10 quantities"), "quantityTwice");
    expect([full.message(uk), full.detail]).toEqual(["Замовлення тим часом змінилось. Перевірте його й спробуйте ще раз.", "a product has at most 10 quantities"]);
    expect(orderErrorOf(failed(400, "body must be object"), "quantityTwice").detail).toBe("body must be object");
  });
});
