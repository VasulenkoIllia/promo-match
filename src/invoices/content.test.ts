import { describe, expect, it } from "vitest";
import { confirmationContent } from "../confirmations/content.js";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { deductionFault, type GivenPrepayment, invoiceContent, prepaymentContent, prepaymentParts } from "./content.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const PERSON = { ...CLIENT, kind: "person", companyName: null } as const;
const QUANTITIES = [quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))];
const offerOf = (row: ReturnType<typeof orderRow>, quantities: number[]) => ({ number: "AN-1000", content: contentOf(row), quantities });
const FROM = { confirmationNumber: "AB-1000", deliveryNoteNumber: "LI-1000", seller: SELLER, manager: "Erika Beispiel" };
const invoiced = (row = orderRow(QUANTITIES), quantities = [250], prepayment: GivenPrepayment | null = null) =>
  invoiceContent({ ...FROM, offer: offerOf(row, quantities), prepayment, terms: { deliveredOn: "2027-01-02", paymentDays: 14 } });
const askedOf = (row: ReturnType<typeof orderRow>, quantities: number[], percent: number): GivenPrepayment => ({
  number: "RE-1000", issuedOn: "2027-01-01",
  content: prepaymentContent({
    confirmationNumber: "AB-1000", offer: offerOf(row, quantities), seller: SELLER, manager: "Erika Beispiel", terms: { percent, deliveredOn: "2027-01-20", paymentDays: 14 },
  }),
});

describe("invoiceContent", () => {
  it("asks an organisation for the net price and VAT of the sum", () => {
    expect(invoiced()).toMatchObject({
      deliveryNoteNumber: "LI-1000", clientNumber: "1000", deliveredOn: "2027-01-02", paymentDays: 14,
      products: [{ title: "Tasse", quantity: 250, unitPrice: "1.80", discountPercent: "3.00", discountAmount: "13.50", total: "436.50" }],
      sum: { net: "436.50", vat: "82.94", gross: "519.44" }, prepayment: null, left: { net: "436.50", vat: "82.94", gross: "519.44" },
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
    expect(invoiceContent({ ...FROM, offer, prepayment: null, terms: { deliveredOn: "2027-01-02", paymentDays: 0 } }).clientNumber).toBeNull();
  });
});

// The client's samples: 2 products of 100 and 200 pieces at 2.00 and 1.00 net, 60 % before the delivery
function sampleOrder(client: typeof CLIENT, discount: string) {
  const row = orderRow([quantity(5, 100, net("2"))], client);
  const [item] = row.items;
  if (!item) throw new Error("no product");
  const discountPercent = new Prisma.Decimal(discount);
  return { ...row, items: [{ ...item, discountPercent }, { ...item, id: 2, discountPercent, quantities: [quantity(6, 200, net("1"))] }] };
}

describe("an invoice before the delivery", () => {
  it("is of the percent of the net sum of an organisation, and of the sum with VAT of a person", () => {
    expect(askedOf(sampleOrder(CLIENT, "5"), [100, 200], 60).content).toMatchObject({
      confirmationNumber: "AB-1000", clientNumber: "1000", percent: 60, deliveredOn: "2027-01-20", paymentDays: 14, vatPercent: "19.00",
      sum: { net: "228.00", vat: "43.32", gross: "271.32" },
    });
    expect(askedOf(sampleOrder(PERSON, "3"), [100, 200], 60).content.sum).toEqual({ net: "232.80", vat: "44.23", gross: "277.03" });
  });

  it("has what each percent comes to, the last one the whole sum", () => {
    const offer = offerOf(orderRow(QUANTITIES), [250]);
    const parts = prepaymentParts(offer);
    expect([parts.length, parts[59], parts[99]]).toEqual([100, askedOf(orderRow(QUANTITIES), [250], 60).content.sum, invoiced().sum]);
  });

  it("has no cost, markup, purchase price or supplier in it, nor has the one that takes it off", () => {
    const row = orderRow([quantity(5, 100), quantity(6, 250)]);
    const asked = askedOf(row, [250], 60);
    const content = JSON.stringify([asked.content, invoiced(row, [250], asked)]);
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });
});

describe("a final invoice", () => {
  it("has the whole sum, what was asked for before, and what is left of it", () => {
    const row = sampleOrder(PERSON, "3");
    expect(invoiced(row, [100, 200], askedOf(row, [100, 200], 60))).toMatchObject({
      confirmationNumber: "AB-1000", sum: { net: "388.00", vat: "73.72", gross: "461.72" },
      prepayment: { number: "RE-1000", issuedOn: "2027-01-01", percent: 60, sum: { gross: "277.03" } }, left: { net: "155.20", vat: "29.49", gross: "184.69" },
    });
  });

  it("takes what was asked for off the sum of another offer, as long as it is no less", () => {
    const asked = askedOf(orderRow(QUANTITIES), [250], 100);
    const dearer = orderRow([quantity(7, 300, net("1.8"))]);
    expect(deductionFault(offerOf(dearer, [300]), asked)).toBeNull();
    expect(invoiced(dearer, [300], asked).left).toEqual({ net: "87.30", vat: "16.58", gross: "103.88" });
    expect(deductionFault(offerOf(orderRow(QUANTITIES), [250]), asked)).toBeNull();
    expect(deductionFault(offerOf(orderRow(QUANTITIES), [100]), asked)).toBe("prepayment-exceeds");
  });

  it("never takes off what another client was asked for, or with another VAT", () => {
    const asked = askedOf(orderRow(QUANTITIES), [250], 10);
    const faultOf = (client: typeof CLIENT, change: Partial<ReturnType<typeof orderRow>> = {}) =>
      deductionFault(offerOf({ ...orderRow(QUANTITIES, client), ...change }, [250]), asked);
    // The number tells them apart, whatever they are called
    expect(faultOf({ ...CLIENT, companyName: "Muster AG", street: "Weg 3" })).toBeNull();
    expect(faultOf({ ...CLIENT, number: "1001" })).toBe("prepayment-differs");
    expect(faultOf(CLIENT, { vatPercent: new Prisma.Decimal("7") })).toBe("prepayment-differs");
  });

  it("tells the client by the name where an offer did not keep the number", () => {
    const asked = askedOf(orderRow(QUANTITIES), [250], 10);
    const faultOf = (client: typeof CLIENT) => {
      const offer = offerOf(orderRow(QUANTITIES, client), [250]);
      delete offer.content.clientNumber;
      return deductionFault(offer, asked);
    };
    expect([faultOf(CLIENT), faultOf({ ...CLIENT, companyName: "Andere GmbH" })]).toEqual([null, "prepayment-differs"]);
  });
});
