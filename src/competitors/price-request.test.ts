import { describe, expect, it } from "vitest";
import { priceForm, priceRequest, PriceRequestError } from "./price-request.js";

const PRINTING = { colorOptions: ["Unbedruckt", "1 Farbe", "Gravur"], techniques: ["Gravur"] };
const ATTRIBUTES = { quantitySteps: [{ quantity: 50, discount_percent: 2 }, { quantity: 25, discount_percent: null }], minQuantity: 25 };
const FORM = priceForm({ code: "competitor-a", printing: PRINTING, attributes: ATTRIBUTES, priceQuantities: [250] });
const formOf = (attributes: object, priceQuantities: number[]) =>
  priceForm({ code: "competitor-c", printing: PRINTING, attributes, priceQuantities });

describe("priceForm", () => {
  it("offers the site's quantities and kinds of printing as the import has them", () => {
    expect(FORM).toEqual({ quantitySteps: [25, 50], minQuantity: 25, printOptions: ["Unbedruckt", "1 Farbe", "Gravur"], pace: "minutes" });
  });

  it("takes the scale of another site from its prices, and offers no printing its order cannot be held to", () => {
    expect(formOf({}, [500, 50, 250])).toEqual({ quantitySteps: [50, 250, 500], minQuantity: 50, printOptions: [], pace: "quick" });
    // The record's own smallest order counts, where it has one
    expect(formOf({ minQuantity: 100 }, [50, 250]).minQuantity).toBe(100);
  });

  it("offers no part of a scale too long to tick", () => {
    const steps = (count: number) => Array.from({ length: count }, (_each, index) => (index + 1) * 10);
    expect(formOf({}, steps(30)).quantitySteps).toHaveLength(30);
    expect(formOf({}, steps(31))).toMatchObject({ quantitySteps: [], minQuantity: 10 });
  });

  it("offers nothing for a product without them, or with them broken", () => {
    const empty = { quantitySteps: [], minQuantity: null, printOptions: [] };
    expect(formOf({}, [])).toEqual({ ...empty, pace: "quick" });
    expect(priceForm({
      code: "competitor-a", printing: { colorOptions: [1, ""] }, priceQuantities: [250],
      attributes: { quantitySteps: [25, { quantity: "50" }], minQuantity: "25" },
    })).toEqual({ ...empty, pace: "minutes" });
  });
});

describe("priceRequest", () => {
  it("narrows by quantity and printing", () => {
    expect(priceRequest({ quantities: [300, 100], isSiteQuantities: false, printOptions: ["1 Farbe"] }, FORM, "competitor-a"))
      .toEqual({ quantities: [100, 300], isSiteQuantities: false, printOptions: ["1 Farbe"], isRenewed: false });
  });

  it("names no kind of printing when all are picked, so any later order can use the snapshot", () => {
    expect(priceRequest({ quantities: [], isSiteQuantities: true, printOptions: ["Gravur", "Unbedruckt", "1 Farbe"] }, FORM, "competitor-a").printOptions).toEqual([]);
  });

  it("refuses an order of no quantity", () => {
    expect(() => priceRequest({ quantities: [], isSiteQuantities: false, printOptions: [] }, FORM, "competitor-a")).toThrow(PriceRequestError);
  });

  it("refuses a kind of printing where the service cannot hold an order to it", () => {
    const ask = (printOptions: string[]) => () =>
      priceRequest({ quantities: [300], isSiteQuantities: false, printOptions }, formOf({}, [50]), "competitor-c");
    expect(ask(["1 Farbe"])).toThrow(PriceRequestError);
    expect(ask([])()).toMatchObject({ quantities: [300], printOptions: [] });
  });
});
