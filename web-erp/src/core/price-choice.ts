// What a user picks in the form of a collection of prices (catalog/PriceOrderForm.tsx): the site's quantities by ticks,
// their own by numbers, the kinds of printing by ticks. Pure.
import type { PriceForm, PriceRequest } from "./prices-api";

// The collection service's own bounds (src/competitors/price-request.ts)
export const MAX_QUANTITIES = 10;
const MAX_QUANTITY = 1_000_000;
const WHOLE_NUMBER = /^\d{1,7}$/;

export interface PriceChoice {
  // The site's whole scale; with it no step is listed in steps
  isEvery: boolean;
  steps: number[];
  // As typed: "300, 1500"
  own: string;
  prints: string[];
}

export type QuantityIssue = "none" | "notNumbers" | "belowMin" | "tooMany";
export interface ChoiceIssues {
  quantities: QuantityIssue | null;
  // No kind of printing ticked
  hasNoPrints: boolean;
}

export const initialChoice = (form: PriceForm): PriceChoice => ({ isEvery: false, steps: [], own: "", prints: form.printOptions });

export function withStep(choice: PriceChoice, form: PriceForm, step: number, isTicked: boolean): PriceChoice {
  const before = choice.isEvery ? form.quantitySteps : choice.steps;
  const steps = isTicked ? [...before, step] : before.filter((each) => each !== step);
  const isEvery = form.quantitySteps.every((each) => steps.includes(each));
  return { ...choice, isEvery, steps: isEvery ? [] : steps };
}

export function withPrint(choice: PriceChoice, form: PriceForm, name: string, isTicked: boolean): PriceChoice {
  // In the site's order, whatever the order of the ticks
  const prints = form.printOptions.filter((each) => (each === name ? isTicked : choice.prints.includes(each)));
  return { ...choice, prints };
}

// null: something in it is not a quantity. A space inside a number is refused rather than guessed: "1 500" is one
// quantity or two
export function typedEach(own: string): number[] | null {
  const parts = own.split(/[,;]/).map((part) => part.trim()).filter((part) => part !== "");
  const numbers = parts.map((part) => (WHOLE_NUMBER.test(part) ? Number(part) : 0));
  return numbers.every((number) => number >= 1 && number <= MAX_QUANTITY) ? numbers : null;
}

// The same, one typed twice taken once
export function ownQuantities(own: string): number[] | null {
  const numbers = typedEach(own);
  return numbers && [...new Set(numbers)];
}

function quantitiesOf(choice: PriceChoice): number[] {
  const own = ownQuantities(choice.own) ?? [];
  return [...new Set([...(choice.isEvery ? [] : choice.steps), ...own])].sort((left, right) => left - right);
}

export function choiceIssues(choice: PriceChoice, form: PriceForm): ChoiceIssues {
  const own = ownQuantities(choice.own);
  const quantities = quantitiesOf(choice);
  const issue = own === null ? "notNumbers"
    : form.minQuantity !== null && own.some((each) => each < (form.minQuantity ?? 0)) ? "belowMin"
      : quantities.length > MAX_QUANTITIES ? "tooMany"
        : !choice.isEvery && !quantities.length ? "none" : null;
  return { quantities: issue, hasNoPrints: form.printOptions.length > 0 && !choice.prints.length };
}

// Of a choice without issues
export function requestOf(choice: PriceChoice): PriceRequest {
  return { quantities: quantitiesOf(choice), isSiteQuantities: choice.isEvery, printOptions: choice.prints };
}
