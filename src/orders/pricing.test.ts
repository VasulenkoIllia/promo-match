import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { orderSums, prepaymentSums, type PricingTerms, quantityAmounts, type QuantityCosts, sumsLeft } from "./pricing.js";

const decimal = (value: string) => new Prisma.Decimal(value);
const ORGANISATION: PricingTerms = { isPerson: false, vatPercent: decimal("19") };
const PERSON: PricingTerms = { isPerson: true, vatPercent: decimal("19") };

function costsOf(quantity: number, values: Partial<Record<Exclude<keyof QuantityCosts, "quantity">, string>>): QuantityCosts {
  const of = (key: keyof typeof values) => (values[key] === undefined ? null : decimal(values[key]));
  return {
    quantity, purchasePrice: of("purchasePrice"), printCost: of("printCost") ?? decimal("0"), otherCost: of("otherCost") ?? decimal("0"),
    markupPercent: of("markupPercent"), netPrice: of("netPrice"),
  };
}

// As the API writes them: text, null for what is not known
function amounts(costs: QuantityCosts, discount: string, terms: PricingTerms) {
  const answer = quantityAmounts(costs, decimal(discount), terms);
  return Object.fromEntries(Object.entries(answer).map(([key, value]) => [key, (value as Prisma.Decimal | null)?.toString() ?? null]));
}
const sums = (totals: string[], terms: PricingTerms) => {
  const { net, vat, gross } = orderSums(totals.map(decimal), terms);
  return [net.toFixed(2), vat.toFixed(2), gross.toFixed(2)];
};

// The client's sample documents: two products of 100 and 200 pieces at 2.00 and 1.00 net
describe("the client's samples", () => {
  it("gives an organisation net prices and VAT of the sum, 5 % off each product", () => {
    expect(amounts(costsOf(100, { netPrice: "2" }), "5", ORGANISATION))
      .toMatchObject({ unitPrice: "2", subtotal: "200", discountAmount: "10", total: "190" });
    expect(amounts(costsOf(200, { netPrice: "1" }), "5", ORGANISATION)).toMatchObject({ unitPrice: "1", discountAmount: "10", total: "190" });
    expect(sums(["190", "190"], ORGANISATION)).toEqual(["380.00", "72.20", "452.20"]);
  });

  it("gives a person prices with VAT and takes the VAT out of the sum, 3 % off each product", () => {
    expect(amounts(costsOf(100, { netPrice: "2" }), "3", PERSON))
      .toMatchObject({ netPrice: "2", unitPrice: "2.38", subtotal: "238", discountAmount: "7.14", total: "230.86" });
    expect(amounts(costsOf(200, { netPrice: "1" }), "3", PERSON)).toMatchObject({ unitPrice: "1.19", discountAmount: "7.14", total: "230.86" });
    expect(sums(["230.86", "230.86"], PERSON)).toEqual(["388.00", "73.72", "461.72"]);
  });
});

describe("quantityAmounts", () => {
  it("adds the purchase, the printing per piece and the other costs of the whole quantity, and puts the markup on it", () => {
    const costs = costsOf(100, { purchasePrice: "1.2345", printCost: "0.35", otherCost: "45", markupPercent: "40" });
    expect(amounts(costs, "0", ORGANISATION)).toEqual({
      unitCost: "2.0345", runCost: "203.45", markupPercent: "40", netPrice: "2.85", unitPrice: "2.85", subtotal: "285", discountAmount: "0", total: "285",
    });
  });

  it("counts the percent out of a price the user set, below the cost too", () => {
    const costs = { purchasePrice: "1.2345", printCost: "0.35", otherCost: "45" };
    expect(amounts(costsOf(100, { ...costs, netPrice: "3" }), "0", ORGANISATION)).toMatchObject({ netPrice: "3", markupPercent: "47.46" });
    expect(amounts(costsOf(100, { ...costs, netPrice: "2" }), "0", ORGANISATION)).toMatchObject({ netPrice: "2", markupPercent: "-1.7" });
  });

  it("takes the price from the cost before its rounding: a setup of 10 on 3000 pieces is a third of a cent on each", () => {
    // 0.02 + 0.00333... = 0.02333..., half as much again 0.035 to the last digit, so 0.04; the shown 0.0233 would give 0.03
    const costs = costsOf(3000, { purchasePrice: "0.02", otherCost: "10", markupPercent: "50" });
    expect(amounts(costs, "0", ORGANISATION)).toMatchObject({ unitCost: "0.0233", runCost: "70", netPrice: "0.04" });
  });

  it("rounds half a cent up, in a price and in a discount", () => {
    expect(amounts(costsOf(1, { purchasePrice: "0.125", markupPercent: "0" }), "0", ORGANISATION)).toMatchObject({ netPrice: "0.13" });
    expect(amounts(costsOf(1, { netPrice: "0.5" }), "5", ORGANISATION)).toMatchObject({ discountAmount: "0.03", total: "0.47" });
  });

  it("rounds a person's price for one piece, not for the sum: 0.15 net is 0.18 a piece, 180 for a thousand", () => {
    expect(amounts(costsOf(1000, { netPrice: "0.15" }), "0", PERSON)).toMatchObject({ unitPrice: "0.18", total: "180" });
  });

  it("has no cost and no price by a markup without the purchase price, but keeps a price the user set", () => {
    const nothing = { unitPrice: null, subtotal: null, discountAmount: null, total: null };
    expect(amounts(costsOf(100, { printCost: "0.35", markupPercent: "40" }), "0", ORGANISATION))
      .toEqual({ unitCost: null, runCost: null, markupPercent: "40", netPrice: null, ...nothing });
    expect(amounts(costsOf(100, { netPrice: "2" }), "0", ORGANISATION)).toMatchObject({ unitCost: null, markupPercent: null, total: "200" });
    // The admin has set no default markup
    expect(amounts(costsOf(100, { purchasePrice: "1" }), "0", ORGANISATION)).toMatchObject({ unitCost: "1", markupPercent: null, ...nothing });
  });

  it("has no percent on a cost of nothing", () => {
    expect(amounts(costsOf(10, { purchasePrice: "0", netPrice: "2" }), "0", ORGANISATION)).toMatchObject({ unitCost: "0", markupPercent: null, total: "20" });
    expect(amounts(costsOf(10, { purchasePrice: "0", markupPercent: "40" }), "0", ORGANISATION)).toMatchObject({ netPrice: "0", total: "0" });
  });

  it("keeps every cent of the largest order the API takes", () => {
    const costs = costsOf(1_000_000, { purchasePrice: "99999999.9999", otherCost: "99999999.99", markupPercent: "1000" });
    // 1100001099.9988... a piece
    expect(amounts(costs, "0", ORGANISATION)).toMatchObject({ runCost: "100000099999899.99", netPrice: "1100001100" });
  });
});

describe("orderSums", () => {
  it("adds up to the gross whatever the rounding: the VAT is what is left", () => {
    expect(sums(["0.05"], ORGANISATION)).toEqual(["0.05", "0.01", "0.06"]);
    expect(sums(["100"], PERSON)).toEqual(["84.03", "15.97", "100.00"]);
    expect(sums(["100"], { isPerson: true, vatPercent: decimal("0") })).toEqual(["100.00", "0.00", "100.00"]);
  });
});

describe("prepaymentSums and sumsLeft", () => {
  const text = ({ net, vat, gross }: ReturnType<typeof orderSums>) => [net.toFixed(2), vat.toFixed(2), gross.toFixed(2)];
  const split = (totals: string[], percent: number, terms: PricingTerms) => {
    const whole = orderSums(totals.map(decimal), terms);
    const asked = prepaymentSums(whole, percent, terms);
    return { whole, asked, left: sumsLeft(whole, asked) };
  };

  it("come to the client's samples: 60 % of a person's and of an organisation's order, and what is left", () => {
    const person = split(["230.86", "230.86"], 60, PERSON);
    expect([text(person.asked), text(person.left)]).toEqual([["232.80", "44.23", "277.03"], ["155.20", "29.49", "184.69"]]);
    const organisation = split(["190", "190"], 60, ORGANISATION);
    expect([text(organisation.asked), text(organisation.left)]).toEqual([["228.00", "43.32", "271.32"], ["152.00", "28.88", "180.88"]]);
  });

  it("leave nothing after the whole of it", () => {
    for (const terms of [ORGANISATION, PERSON]) {
      const { whole, asked, left } = split(["190.01", "0.07"], 100, terms);
      expect(text(asked)).toEqual(text(whole));
      expect(text(left)).toEqual(["0.00", "0.00", "0.00"]);
    }
  });

  it("come to the whole to a cent for each percent, never to less than nothing, whatever the rounding", () => {
    for (const terms of [ORGANISATION, PERSON, { isPerson: true, vatPercent: decimal("7") }, { isPerson: false, vatPercent: decimal("0") }]) {
      for (const total of ["0.01", "0.03", "1.99", "33.33", "461.72", "1234.57", "99999.99"]) {
        for (let percent = 1; percent <= 100; percent += 1) {
          const { whole, asked, left } = split([total], percent, terms);
          for (const sum of [asked, left]) {
            expect(sum.net.add(sum.vat).equals(sum.gross)).toBe(true);
            expect([sum.net, sum.vat, sum.gross].every((value) => !value.isNegative() && value.decimalPlaces() <= 2)).toBe(true);
          }
          expect(asked.gross.add(left.gross).equals(whole.gross)).toBe(true);
        }
      }
    }
  });
});
