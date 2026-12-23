import { describe, expect, it } from "vitest";
import { priceForm, priceRequest, PriceRequestError } from "./price-request.js";

const PRINTING = { colorOptions: ["Unbedruckt", "1 Farbe", "Gravur"], techniques: ["Gravur"] };
const ATTRIBUTES = { quantitySteps: [{ quantity: 50, discount_percent: 2 }, { quantity: 25, discount_percent: null }], minQuantity: 25 };
const FORM = priceForm(PRINTING, ATTRIBUTES);

describe("priceForm", () => {
  it("offers the site's quantities and kinds of printing as the import has them", () => {
    expect(FORM).toEqual({ quantitySteps: [25, 50], minQuantity: 25, printOptions: ["Unbedruckt", "1 Farbe", "Gravur"] });
  });

  it("offers nothing for a product without them, or with them broken", () => {
    const empty = { quantitySteps: [], minQuantity: null, printOptions: [] };
    expect(priceForm(null, {})).toEqual(empty);
    expect(priceForm({ colorOptions: [1, ""] }, { quantitySteps: [25, { quantity: "50" }], minQuantity: "25" })).toEqual(empty);
  });
});

describe("priceRequest", () => {
  it("narrows by quantity and printing", () => {
    expect(priceRequest({ quantities: [300, 100], isSiteQuantities: false, printOptions: ["1 Farbe"] }, FORM))
      .toEqual({ quantities: [100, 300], isSiteQuantities: false, printOptions: ["1 Farbe"], isRenewed: false });
  });

  it("names no kind of printing when all are picked, so any later order can use the snapshot", () => {
    expect(priceRequest({ quantities: [], isSiteQuantities: true, printOptions: ["Gravur", "Unbedruckt", "1 Farbe"] }, FORM).printOptions).toEqual([]);
  });

  it("refuses an order of no quantity", () => {
    expect(() => priceRequest({ quantities: [], isSiteQuantities: false, printOptions: [] }, FORM)).toThrow(PriceRequestError);
  });
});
