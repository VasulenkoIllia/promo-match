import { describe, expect, it } from "vitest";
import { decimalFieldText, orderIdOf, ordersParamsOf, ordersQueryOf, typedDecimal, typedOrderQuantities, typedQuantity } from "./orders-form";

describe("typedDecimal", () => {
  it("takes a comma or a point, and spaces between the digits", () => {
    expect(["1,25", "1.25", " 1 250,5 ", "0"].map((text) => typedDecimal(text, 2))).toEqual(["1.25", "1.25", "1250.5", "0"]);
  });
  it("tells an empty field from a wrong one: neither is a zero", () => {
    expect(typedDecimal("  ", 2)).toBeNull();
    for (const text of ["1,255", "-1", "1,2,3", "1.250,50", "abc", "123456789", ","]) expect([text, typedDecimal(text, 2)]).toEqual([text, undefined]);
    expect(["0,1234", "00050", "00,5"].map((text) => typedDecimal(text, 4))).toEqual(["0.1234", "50", "0.5"]);
  });
  it("holds the bound", () => {
    expect([typedDecimal("100", 2, 100), typedDecimal("100,01", 2, 100)]).toEqual(["100", undefined]);
  });
});

describe("quantities", () => {
  it("takes one whole number", () => {
    expect(["250", " 1 000 ", "0", "1,5", "", "1000001"].map(typedQuantity)).toEqual([250, 1000, undefined, undefined, undefined, undefined]);
  });
  it("takes several, ascending, or says what is wrong", () => {
    expect(typedOrderQuantities("500, 100; 250")).toEqual([100, 250, 500]);
    expect(typedOrderQuantities(" ")).toBe("none");
    expect(typedOrderQuantities("100, x")).toBe("notNumbers");
    expect(typedOrderQuantities("1,2,3,4,5,6,7,8,9,10,11")).toBe("tooMany");
  });
  it("says a quantity is repeated rather than taking it once", () => {
    for (const text of ["250, 250", "100, 250, 0250", "1,2,3,4,5,6,7,8,9,10,10"]) expect([text, typedOrderQuantities(text)]).toEqual([text, "twice"]);
    expect(typedOrderQuantities("250,")).toEqual([250]);
  });
});

describe("decimalFieldText", () => {
  it("shows the server's decimal in the language's own way, without the zeros it pads with", () => {
    expect(["1.2300", "1.2345", "0.0000", "12345.60"].map((value) => decimalFieldText(value, 2, "uk-UA"))).toEqual(["1,23", "1,2345", "0,00", "12345,60"]);
    expect(["40.00", "47.46", "-1.70"].map((value) => decimalFieldText(value, 0, "en-GB"))).toEqual(["40", "47.46", "-1.7"]);
    expect(decimalFieldText(null, 2, "uk-UA")).toBe("");
  });
});

describe("the list's address", () => {
  it("holds the state and the page alone", () => {
    expect(ordersQueryOf(new URLSearchParams("status=open&page=3&text=Muster"))).toEqual({ status: "open", page: 3 });
    expect(ordersQueryOf(new URLSearchParams("status=sent&page=0"))).toEqual({ page: 1 });
    expect(ordersParamsOf({ status: "done", page: 2 }).toString()).toBe("status=done&page=2");
    expect(ordersParamsOf({ page: 1 }).toString()).toBe("");
  });
  it("knows an order's number", () => {
    expect(["12", "0", "x", undefined].map(orderIdOf)).toEqual([12, null, null, null]);
  });
});
