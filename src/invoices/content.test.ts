import { describe, expect, it } from "vitest";
import { confirmationContent } from "../confirmations/content.js";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { invoiceContent } from "./content.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const PERSON = { ...CLIENT, kind: "person", companyName: null } as const;
const QUANTITIES = [quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))];
const offerOf = (row: ReturnType<typeof orderRow>, quantities: number[]) => ({ number: "AN-1000", content: contentOf(row), quantities });
const invoiced = (row = orderRow(QUANTITIES), quantities = [250]) => invoiceContent({
  deliveryNoteNumber: "LI-1000", offer: offerOf(row, quantities), seller: SELLER, manager: "Erika Beispiel", terms: { deliveredOn: "2027-01-02", paymentDays: 14 },
});

describe("invoiceContent", () => {
  it("asks an organisation for the net price and VAT of the sum", () => {
    expect(invoiced()).toMatchObject({
      deliveryNoteNumber: "LI-1000", clientNumber: "1000", deliveredOn: "2027-01-02", paymentDays: 14,
      products: [{ title: "Tasse", quantity: 250, unitPrice: "1.80", discountPercent: "3.00", discountAmount: "13.50", total: "436.50" }],
      sum: { net: "436.50", vat: "82.94", gross: "519.44" },
    });
  });

  it("asks a person for the price with VAT, and takes VAT out of the sum", () => {
    expect(invoiced(orderRow(QUANTITIES, PERSON), [100])).toMatchObject({
      products: [{ unitPrice: "2.38", discountAmount: "7.14", total: "230.86" }], sum: { net: "194.00", vat: "36.86", gross: "230.86" },
    });
  });

  it("comes to the sums of the confirmation of the same offer", () => {
    for (const client of [CLIENT, PERSON]) {
      const row = orderRow([quantity(5, 333, net("1.07"))], client);
      const [item] = row.items;
      if (!item) throw new Error("no product");
      const order = { ...row, items: [1, 2, 3].map((id) => ({ ...item, id })) };
      const quantities = [333, 333, 333];
      const { products, sum } = confirmationContent({
        offer: offerOf(order, quantities), seller: SELLER, manager: "Erika Beispiel", terms: { deliveryTime: null, deliveryAddress: null, comment: null },
      });
      expect(invoiced(order, quantities)).toMatchObject({ products, sum });
    }
  });

  it("has no cost, markup, purchase price or supplier in it", () => {
    const content = JSON.stringify(invoiced(orderRow([quantity(5, 100), quantity(6, 250)])));
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });

  it("has no client number of an offer that did not keep it", () => {
    const offer = offerOf(orderRow(QUANTITIES), [250]);
    delete offer.content.clientNumber;
    expect(invoiceContent({ deliveryNoteNumber: "LI-1000", offer, seller: SELLER, manager: "E", terms: { deliveredOn: "2027-01-02", paymentDays: 0 } }).clientNumber).toBeNull();
  });
});
