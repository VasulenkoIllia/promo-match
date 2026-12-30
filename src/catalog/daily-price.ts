// The daily price of a competitor's product for the top of its card (owner's request 2026-12-30): every quantity of its
// variants' scales with the price a comparison would show for it (src/price-comparisons/quantity-price.ts), and what that
// price holds. Out of the nightly import alone; the grid collected on request stands apart. Pure.
import { type CompetitorCode, type PriceTerms, priceTermsOf } from "../competitors/supplier-codes.js";
import {
  isDeliveryIncluded, type NoPrice, quantityPrice, type RunPrice, type StepRule, stepRuleOf,
} from "../price-comparisons/quantity-price.js";
import type { ResultVariant } from "../search/results.js";

export interface DailyStep extends RunPrice {
  quantity: number;
}

// Why a comparison has no price for some quantities between the steps or above the last one
export type DailyLimit = Extract<NoPrice, { kind: "maximum" | "increment" }>;

export interface DailyPrice {
  priceTerms: PriceTerms | null;
  // The price holds the delivery, and the site does not say how much of it
  isDeliveryIncluded: boolean;
  // Only the quantities below have a price; false: each holds up to the next one
  isOwnSteps: boolean;
  // null: any quantity from the first one up has a price, or isOwnSteps tells which
  limit: DailyLimit | null;
  // Ascending, at least one
  steps: DailyStep[];
}

export interface DailyFacts {
  competitor: CompetitorCode;
  // The product's attributes, as text: the terms, the quantities it is sold by, what the delivery costs on top
  priceTerms: string | null;
  isAnyQuantity: string | null;
  quantityStep: string | null;
  deliveryPrice: string | null;
  // The source's discount on an order placed online (onlineDiscountOf); null: none
  onlinePercent: number | null;
}

function limitOf(rule: StepRule, first: number, last: number): DailyLimit | null {
  if (rule.kind === "own-steps") return null;
  if (rule.isBounded) return { kind: "maximum", quantity: last };
  return rule.increment > 1 ? { kind: "increment", minimum: first, increment: rule.increment } : null;
}

// null: no active variant has a price
export function dailyPriceOf(variants: Pick<ResultVariant, "price" | "priceSteps">[], facts: DailyFacts): DailyPrice | null {
  const { competitor, onlinePercent } = facts;
  const scales = variants.flatMap(({ price, priceSteps }) => (price ? [{ currency: price.currency, steps: [price, ...priceSteps] }] : []));
  const rule = stepRuleOf(competitor, facts);
  const quantities = [...new Set(scales.flatMap(({ steps }) => steps.map((step) => step.minQuantity)))].sort((left, right) => left - right);
  const steps = quantities.flatMap((quantity) => {
    const price = quantityPrice(scales, quantity, rule, onlinePercent);
    return price.kind === "price" ? [{ ...price, quantity }] : [];
  });
  const [first] = steps;
  const last = steps.at(-1);
  if (!first || !last) return null;
  const priceTerms = priceTermsOf(competitor, facts.priceTerms);
  return {
    priceTerms, isDeliveryIncluded: isDeliveryIncluded(competitor, priceTerms, facts.deliveryPrice), isOwnSteps: rule.kind === "own-steps",
    limit: limitOf(rule, first.quantity, last.quantity), steps,
  };
}
