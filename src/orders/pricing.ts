// What a quantity of an order's product costs us and what the client pays for it, and the order's sums (docs/integrations.md,
// «Замовлення»; owner's decisions 2026-12-31). Decimal all the way, rounded half up where a document prints a number. Pure.
import { Prisma } from "../generated/prisma/client.js";

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

// The one currency of the orders: a purchase price in another is typed anew by the user, never converted
export const ORDER_CURRENCY = "EUR";
const CENTS = 2;
const COST_PLACES = 4;
const PERCENT = 100;

export interface PricingTerms {
  // A private person pays prices with VAT, an organisation net ones
  isPerson: boolean;
  vatPercent: Decimal;
}

export interface QuantityCosts {
  quantity: number;
  // Per piece; null: not known, so there is no cost and no price by a markup
  purchasePrice: Decimal | null;
  // Per piece
  printCost: Decimal;
  // Of the whole quantity
  otherCost: Decimal;
  // What the user set, one of the two at most
  markupPercent: Decimal | null;
  netPrice: Decimal | null;
}

export interface QuantityAmounts {
  // The cost per piece and of the whole quantity; null: the purchase price is not known
  unitCost: Decimal | null;
  runCost: Decimal | null;
  // The one the user set, the other computed; null: nothing to compute it from
  markupPercent: Decimal | null;
  netPrice: Decimal | null;
  // Of a piece as the client's document prints it: net for an organisation, with VAT for a person
  unitPrice: Decimal | null;
  // The pieces at that price, what the discount takes off, and the rest
  subtotal: Decimal | null;
  discountAmount: Decimal | null;
  total: Decimal | null;
}

export interface OrderSums {
  net: Decimal;
  vat: Decimal;
  gross: Decimal;
}

const cents = (value: Decimal): Decimal => value.toDecimalPlaces(CENTS, Decimal.ROUND_HALF_UP);
const share = (value: Decimal, percent: Decimal): Decimal => value.mul(percent).div(PERCENT);
const withPercent = (value: Decimal, percent: Decimal): Decimal => value.add(share(value, percent));

function runCostOf({ quantity, purchasePrice, printCost, otherCost }: QuantityCosts): Decimal | null {
  return purchasePrice && purchasePrice.add(printCost).mul(quantity).add(otherCost);
}

// The user's own price or percent stays as it was set; the other follows the cost
function pricePair({ markupPercent, netPrice, quantity }: QuantityCosts, runCost: Decimal | null): Pick<QuantityAmounts, "markupPercent" | "netPrice"> {
  if (netPrice) {
    const runPrice = netPrice.mul(quantity);
    const isShareKnown = runCost !== null && !runCost.isZero();
    return { netPrice, markupPercent: isShareKnown ? cents(runPrice.div(runCost).sub(1).mul(PERCENT)) : null };
  }
  // From the cost before its rounding for the screen
  return { markupPercent, netPrice: markupPercent && runCost ? cents(withPercent(runCost, markupPercent).div(quantity)) : null };
}

// discountPercent: of the product, the same for each of its quantities
export function quantityAmounts(costs: QuantityCosts, discountPercent: Decimal, { isPerson, vatPercent }: PricingTerms): QuantityAmounts {
  const runCost = runCostOf(costs);
  const pair = pricePair(costs, runCost);
  const cost = {
    unitCost: runCost && runCost.div(costs.quantity).toDecimalPlaces(COST_PLACES, Decimal.ROUND_HALF_UP), runCost: runCost && cents(runCost),
  };
  if (!pair.netPrice) return { ...cost, ...pair, unitPrice: null, subtotal: null, discountAmount: null, total: null };
  // A person's price is rounded with its VAT for one piece, so that the document's price times its pieces is its sum
  const unitPrice = isPerson ? cents(withPercent(pair.netPrice, vatPercent)) : pair.netPrice;
  const subtotal = unitPrice.mul(costs.quantity);
  const discountAmount = cents(share(subtotal, discountPercent));
  return { ...cost, ...pair, unitPrice, subtotal, discountAmount, total: subtotal.sub(discountAmount) };
}

// The sums of the products' totals: VAT comes on top of an organisation's and out of a person's, which hold it already
export function orderSums(totals: Decimal[], { isPerson, vatPercent }: PricingTerms): OrderSums {
  const sum = totals.reduce((left, right) => left.add(right), new Decimal(0));
  if (!isPerson) {
    const vat = cents(share(sum, vatPercent));
    return { net: sum, vat, gross: sum.add(vat) };
  }
  const net = cents(sum.div(withPercent(new Decimal(1), vatPercent)));
  return { net, vat: sum.sub(net), gross: sum };
}

// What a client is asked for before the delivery: percent of the sum the order is priced by, the net one of an organisation
// and the one with VAT of a person, rounded to a cent, and the rest of it counted as of any other sum
export function prepaymentSums({ net, gross }: OrderSums, percent: number, terms: PricingTerms): OrderSums {
  return orderSums([cents(share(terms.isPerson ? gross : net, new Decimal(percent)))], terms);
}

// What is left after it: each sum by itself, so the two invoices come to the whole to a cent, in the net and in the VAT too
export function sumsLeft(whole: OrderSums, asked: OrderSums): OrderSums {
  return { net: whole.net.sub(asked.net), vat: whole.vat.sub(asked.vat), gross: whole.gross.sub(asked.gross) };
}
