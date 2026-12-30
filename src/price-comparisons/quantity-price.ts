// The price of a run of so many pieces out of the daily prices (docs/integrations.md, «Порівняння цін»): the step of the
// scale that holds for it, by the rule of its source. A quantity the source does not sell or does not price gets a
// reason in place of a price, never the price of another quantity. Pure: the prices come in, nothing is read here.
import { type OnlinePrice, withOnlinePrice } from "../competitors/online-discount.js";
import type { CompetitorCode, PriceTerms } from "../competitors/supplier-codes.js";

export interface ScaleStep {
  minQuantity: number;
  // numeric(12,4) as text
  amount: string;
}

// The scale of one variant, its smallest quantity first
export interface Scale {
  currency: string;
  steps: ScaleStep[];
}

// How a source prices the quantities its scale does not name
export type StepRule =
  // The lower step holds between two steps; increment: only so many pieces more than the first step at a time;
  // isBounded: nothing above the last step
  | { kind: "lower-step"; increment: number; isBounded: boolean }
  // Only the quantities of the scale have a price
  | { kind: "own-steps" };

const LOWER_STEP: StepRule = { kind: "lower-step", increment: 1, isBounded: false };
const OWN_STEPS: StepRule = { kind: "own-steps" };

// What the product's record says of its quantities, as text out of its attributes; null: nothing
export interface ScaleFacts {
  isAnyQuantity: string | null;
  quantityStep: string | null;
}

function incrementRule(quantityStep: string | null): StepRule {
  const increment = Number(quantityStep);
  return Number.isInteger(increment) && increment > 0 ? { kind: "lower-step", increment, isBounded: false } : OWN_STEPS;
}

// By the collection service's description of its sources: competitor-a's daily price is of the page's quantity alone,
// competitor-f counts each run on its own, a part of competitor-d's and competitor-e's products is sold by the steps only
const RULES: Record<CompetitorCode, (facts: ScaleFacts) => StepRule> = {
  "competitor-a": () => OWN_STEPS,
  "competitor-b": () => LOWER_STEP,
  "competitor-c": () => LOWER_STEP,
  "competitor-d": ({ isAnyQuantity }) => (isAnyQuantity === "true" ? { kind: "lower-step", increment: 1, isBounded: true } : OWN_STEPS),
  "competitor-e": ({ quantityStep }) => incrementRule(quantityStep),
  "competitor-f": () => OWN_STEPS,
  "competitor-g": () => LOWER_STEP,
};

// null: a supplier, whose price list holds from each step up
export function stepRuleOf(competitor: CompetitorCode | null, facts: ScaleFacts): StepRule {
  return competitor ? RULES[competitor](facts) : LOWER_STEP;
}

// Why a quantity has no price
export type NoPrice =
  // The product has no price at all
  | { kind: "no-price" }
  | { kind: "minimum"; quantity: number }
  | { kind: "maximum"; quantity: number }
  // From the minimum on, so many pieces more at a time
  | { kind: "increment"; minimum: number; increment: number }
  // Ascending; isAll: false, only the nearest priced quantities below and above the one asked for
  | { kind: "own-steps"; quantities: number[]; isAll: boolean };

type StepAnswer = { kind: "price"; amount: string }
  | Exclude<NoPrice, { kind: "no-price" | "own-steps" }>
  | { kind: "own-steps"; quantities: number[] };

// steps: at least one
function stepAnswer(steps: ScaleStep[], quantity: number, rule: StepRule): StepAnswer {
  const quantities = steps.map((step) => step.minQuantity);
  const named = steps.find((step) => step.minQuantity === quantity);
  if (named) return { kind: "price", amount: named.amount };
  if (rule.kind === "own-steps") return { kind: "own-steps", quantities };
  const minimum = Math.min(...quantities);
  const maximum = Math.max(...quantities);
  if (quantity < minimum) return { kind: "minimum", quantity: minimum };
  if (rule.isBounded && quantity > maximum) return { kind: "maximum", quantity: maximum };
  if ((quantity - minimum) % rule.increment) return { kind: "increment", minimum, increment: rule.increment };
  const held = steps.filter((step) => step.minQuantity < quantity)
    .reduce((left, right) => (right.minQuantity > left.minQuantity ? right : left));
  return { kind: "price", amount: held.amount };
}

export interface PriceDifference {
  // Signed, in the currency of both, four decimal places
  amount: string;
  // Signed whole percent of the purchase price
  percent: number;
}

export interface RunPrice {
  kind: "price";
  // Per piece, the lowest of the product's variants
  amount: string;
  currency: string;
  // The variants cost differently at this quantity
  isLowest: boolean;
  // An order placed online (src/competitors/online-discount.ts)
  online?: OnlinePrice;
  // Of a competitor's price without printing, from our purchase price; absent where the two hold different things
  difference?: PriceDifference;
}

export type QuantityPrice = RunPrice | NoPrice;

// competitor-f's scales run to hundreds of quantities: past so many a cell names the nearest two
const MAX_LISTED_QUANTITIES = 5;

// The quantities that have a price, for a cell whose own has none: all of them, or the nearest two of many
export function pricedQuantities(quantities: number[], quantity: number): { quantities: number[]; isAll: boolean } {
  const priced = [...new Set(quantities)].sort((left, right) => left - right);
  if (priced.length <= MAX_LISTED_QUANTITIES) return { quantities: priced, isAll: true };
  const nearest = [priced.findLast((each) => each < quantity), priced.find((each) => each > quantity)];
  return { quantities: nearest.filter((each) => each !== undefined), isAll: false };
}

// The reasons of a product's variants, of which none has a price, as one: the smallest order, else the largest, else
// the quantities of them all
function mergedReason(reasons: Exclude<StepAnswer, { kind: "price" }>[], quantity: number): NoPrice {
  const minimums = reasons.flatMap((reason) => (reason.kind === "minimum" ? [reason.quantity] : []));
  if (minimums.length) return { kind: "minimum", quantity: Math.min(...minimums) };
  const maximums = reasons.flatMap((reason) => (reason.kind === "maximum" ? [reason.quantity] : []));
  if (maximums.length) return { kind: "maximum", quantity: Math.max(...maximums) };
  const increment = reasons.find((reason) => reason.kind === "increment");
  if (increment) return increment;
  const quantities = reasons.flatMap((reason) => (reason.kind === "own-steps" ? reason.quantities : []));
  return quantities.length ? { kind: "own-steps", ...pricedQuantities(quantities, quantity) } : { kind: "no-price" };
}

// The price of a run of a product out of its variants' scales. onlinePercent: the source's discount on an order placed
// online (onlineDiscountOf); null: none
export function quantityPrice(scales: Scale[], quantity: number, rule: StepRule, onlinePercent: number | null): QuantityPrice {
  const answers = scales.filter(({ steps }) => steps.length)
    .map(({ currency, steps }) => ({ currency, answer: stepAnswer(steps, quantity, rule) }));
  const prices = answers.flatMap(({ currency, answer }) => (answer.kind === "price" ? [{ currency, amount: answer.amount }] : []));
  if (!prices.length) return mergedReason(answers.flatMap(({ answer }) => (answer.kind === "price" ? [] : [answer])), quantity);
  const lowest = prices.reduce((left, right) => (Number(right.amount) < Number(left.amount) ? right : left));
  const isLowest = prices.some((price) => Number(price.amount) !== Number(lowest.amount));
  return withOnlinePrice({ kind: "price" as const, ...lowest, isLowest }, onlinePercent);
}

// The competitors whose daily price holds the delivery and cannot be told apart from it (docs/integrations.md,
// «Конкуренти»)
const DELIVERING: readonly CompetitorCode[] = ["competitor-a", "competitor-e", "competitor-f"];

// deliveryPrice: what competitor-f's record asks for the delivery on top of its price, as text; null: it names none.
// The terms printed-no-setup say the same of its printed products
export function isDeliveryIncluded(competitor: CompetitorCode | null, terms: PriceTerms | null, deliveryPrice: string | null): boolean {
  return competitor !== null && DELIVERING.includes(competitor) && terms !== "printed-no-setup" && !(Number(deliveryPrice) > 0);
}

const UNPRINTED_TERMS: readonly PriceTerms[] = ["unprinted-net", "unprinted-print-required"];

// A daily price without printing; false also where the site does not say
export function isUnprintedPrice(terms: PriceTerms | null): boolean {
  return terms !== null && UNPRINTED_TERMS.includes(terms);
}

// The price of the goods alone, as our purchase price is: only such prices are compared with it (owner's decision
// 2026-12-29); every other holds the printing or the delivery, or may
export function isGoodsPrice(terms: PriceTerms | null, isWithDelivery: boolean): boolean {
  return isUnprintedPrice(terms) && !isWithDelivery;
}

// numeric(12,4) in ten-thousandths: whole numbers, so no float rounding creeps into the difference
const UNITS = 10_000;
const AMOUNT_PLACES = 4;
const PERCENT = 100;
export const units = (amount: string): number => Math.round(Number(amount) * UNITS);
export const amountOfUnits = (value: number): string => (value / UNITS).toFixed(AMOUNT_PLACES);

// A competitor's price of the goods (isGoodsPrice) with its difference from the purchase price of the same run
export function withDifference(offer: QuantityPrice, purchase: QuantityPrice | undefined): QuantityPrice {
  if (offer.kind !== "price" || purchase?.kind !== "price") return offer;
  const base = units(purchase.amount);
  if (offer.currency !== purchase.currency || !base) return offer;
  const difference = units(offer.amount) - base;
  return {
    ...offer, difference: { amount: amountOfUnits(difference), percent: Math.round((difference / base) * PERCENT) },
  };
}
