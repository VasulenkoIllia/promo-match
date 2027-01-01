import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { chosenPrices, confirmationContent } from "./content.js";
import type { DeliveryTerms } from "./request.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const PERSON = { ...CLIENT, kind: "person", companyName: null } as const;
const NO_TERMS: DeliveryTerms = { deliveryTime: null, deliveryAddress: null, comment: null };
// A product offered for 100 pieces and for 250
const QUANTITIES = [quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))];
const confirmed = (row = orderRow(QUANTITIES), quantities = [250], terms = NO_TERMS) =>
  confirmationContent({ offer: { number: "AN-1000", content: contentOf(row), quantities }, seller: SELLER, manager: "Erika Beispiel", terms });

describe("confirmationContent", () => {
  it("has the price of the quantity chosen and the sum the offer could not name", () => {
    expect(contentOf(orderRow(QUANTITIES)).sum).toBeNull();
    const content = confirmed();
    expect(content.products).toEqual([{
      title: "Tasse", features: expect.stringContaining("Farbe: weiß") as string, printNote: null, quantity: 250, unitPrice: "1.80", discountPercent: "3.00",
      discountAmount: "13.50", total: "436.50",
    }]);
    expect(content.sum).toEqual({ net: "436.50", vat: "82.94", gross: "519.44" });
  });

  it("gives a person the price with VAT, and takes VAT out of the sum", () => {
    const content = confirmed(orderRow(QUANTITIES, PERSON), [100]);
    expect(content.products[0]).toMatchObject({ unitPrice: "2.38", discountAmount: "7.14", total: "230.86" });
    expect(content.sum).toEqual({ net: "194.00", vat: "36.86", gross: "230.86" });
  });

  it("comes to the sum of the offer where that has one", () => {
    for (const client of [CLIENT, PERSON]) {
      const row = orderRow([quantity(5, 333, net("1.07"))], client);
      const [item] = row.items;
      if (!item) throw new Error("no product");
      // Several products, so that a rounding of each would show
      const order = { ...row, items: [1, 2, 3].map((id) => ({ ...item, id })) };
      expect(confirmed(order, [333, 333, 333]).sum).toEqual(contentOf(order).sum);
    }
  });

  it("has no cost, markup, purchase price or supplier in it", () => {
    const content = JSON.stringify(confirmed(orderRow([quantity(5, 100), quantity(6, 250)])));
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });

  it("names the delivery address only where it is not the client's own", () => {
    const own = "Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland";
    expect(confirmed(undefined, undefined, { ...NO_TERMS, deliveryAddress: own }).deliveryAddress).toBeNull();
    expect(confirmed(undefined, undefined, { ...NO_TERMS, deliveryAddress: "Lager 5\n54321 Hafen" }).deliveryAddress).toBe("Lager 5\n54321 Hafen");
  });
});

describe("chosenPrices", () => {
  const { products } = contentOf(orderRow(QUANTITIES));
  it("are none for a quantity not offered, or for more or fewer products than the offer has", () => {
    expect(chosenPrices(products, [250])).toMatchObject([{ quantity: 250 }]);
    for (const quantities of [[251], [], [100, 250]]) expect(chosenPrices(products, quantities)).toBeNull();
  });
});
