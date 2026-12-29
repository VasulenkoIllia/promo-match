import { describe, expect, it } from "vitest";
import { choiceIssues, initialChoice, requestOf, withPrint, withStep } from "./price-choice";
import type { PriceForm } from "./prices-api";

const FORM: PriceForm = { quantitySteps: [25, 50, 100], minQuantity: 25, printOptions: ["Unbedruckt", "1 Farbe", "Gravur"], pace: "minutes" };
const START = initialChoice(FORM);
const NONE = { quantities: null, hasNoPrints: false };

describe("the form of a collection", () => {
  it("begins with every kind of printing and no quantity", () => {
    expect(START).toEqual({ isEvery: false, steps: [], own: "", prints: FORM.printOptions });
    expect(choiceIssues(START, FORM)).toEqual({ quantities: "none", hasNoPrints: false });
  });

  it("asks for the site's whole scale once every step is ticked, and for the rest once one is not", () => {
    const every = [25, 50, 100].reduce((choice, step) => withStep(choice, FORM, step, true), START);
    expect(requestOf(every)).toMatchObject({ quantities: [], isSiteQuantities: true });
    const rest = withStep(every, FORM, 50, false);
    expect(requestOf(rest)).toMatchObject({ quantities: [25, 100], isSiteQuantities: false });
  });

  it("adds the user's own quantities to the ticked ones, each once", () => {
    const choice = { ...withStep(START, FORM, 100, true), own: " 300,100 ; 1500, " };
    expect(choiceIssues(choice, FORM)).toEqual(NONE);
    expect(requestOf(choice).quantities).toEqual([100, 300, 1500]);
    expect(requestOf({ ...START, isEvery: true, own: "300" })).toMatchObject({ quantities: [300], isSiteQuantities: true });
  });

  it("refuses what is not a quantity rather than guess it", () => {
    for (const own of ["1 500", "abc", "0", "-5", "2.5", "1000001"]) {
      expect(choiceIssues({ ...START, own }, FORM).quantities, own).toBe("notNumbers");
    }
    expect(choiceIssues({ ...START, own: "10" }, FORM).quantities).toBe("belowMin");
    expect(choiceIssues({ ...START, own: "10" }, { ...FORM, minQuantity: null })).toEqual(NONE);
    expect(choiceIssues({ ...START, own: Array.from({ length: 11 }, (_each, index) => 100 + index).join(",") }, FORM).quantities).toBe("tooMany");
  });

  it("needs a kind of printing where the site's are known, and keeps the site's order", () => {
    const bare = FORM.printOptions.reduce((choice, name) => withPrint(choice, FORM, name, false), START);
    expect(choiceIssues({ ...bare, own: "300" }, FORM).hasNoPrints).toBe(true);
    expect(withPrint(withPrint(bare, FORM, "Gravur", true), FORM, "Unbedruckt", true).prints).toEqual(["Unbedruckt", "Gravur"]);
    expect(choiceIssues({ ...START, own: "300", prints: [] }, { ...FORM, printOptions: [] })).toEqual(NONE);
  });
});
