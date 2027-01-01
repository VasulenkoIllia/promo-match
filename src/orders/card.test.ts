import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { type ItemRow, orderCard, type OrderRow, orderSummary, type QuantityRow, type SummaryRow, sumOf } from "./card.js";

const decimal = (value: string) => new Prisma.Decimal(value);
const CLIENT = {
  id: 7, number: "1000", kind: "organisation", salutation: null, companyName: "Muster GmbH", firstName: null, lastName: null, street: null,
  postalCode: null, city: null, country: null, phone: null, email: null, website: null, isArchived: false,
} as const;

function quantityRow(quantity: number, row: Partial<QuantityRow> = {}): QuantityRow {
  return {
    id: quantity, quantity, listPrice: null, listCurrency: null, listMinimum: null, listReadAt: null, purchasePrice: null,
    printCost: decimal("0"), otherCost: decimal("0"), markupPercent: null, netPrice: null, ...row,
  };
}

function itemRow(quantities: QuantityRow[], row: Partial<ItemRow> = {}): ItemRow {
  return {
    id: 1, ownProductId: null, name: "Tasse", code: "T1", supplierName: "Supplier", sku: "T1-01", color: "weiß", size: null, photoUrl: null,
    thumbSha256: null, discountPercent: decimal("0"), variant: { modelId: 3 }, quantities, ...row,
  };
}

const orderRow = (items: ItemRow[], client: OrderRow["client"] = CLIENT): OrderRow => ({
  id: 12, status: "open", vatPercent: decimal("19"), createdAt: new Date("2026-12-31T10:00:00Z"), updatedAt: new Date("2026-12-31T11:00:00Z"),
  client, items,
});

const LISTED = { listPrice: decimal("1.5"), listCurrency: "EUR", listReadAt: new Date("2026-12-31T10:00:00Z") };

describe("orderCard", () => {
  it("takes the list's price until the user types one, and says which it is", () => {
    const listed = quantityRow(100, { ...LISTED, markupPercent: decimal("50") });
    const [first] = orderCard(orderRow([itemRow([listed])])).items[0]?.quantities ?? [];
    expect(first).toMatchObject({
      list: { price: { amount: "1.5000", currency: "EUR" }, minimum: null, readAt: "2026-12-31T10:00:00.000Z" },
      purchasePrice: "1.5000", isPurchaseTyped: false, unitCost: "1.5000", pricedBy: "markup", markupPercent: "50.00", netPrice: "2.25", total: "225.00",
    });
    const [typed] = orderCard(orderRow([itemRow([{ ...listed, purchasePrice: decimal("1.2") }])])).items[0]?.quantities ?? [];
    expect(typed).toMatchObject({ list: { price: { amount: "1.5000" } }, purchasePrice: "1.2000", isPurchaseTyped: true, netPrice: "1.80" });
  });

  it("shows a price in another currency and counts nothing from it", () => {
    const foreign = quantityRow(100, { ...LISTED, listCurrency: "PLN", markupPercent: decimal("50") });
    const [quantity] = orderCard(orderRow([itemRow([foreign])])).items[0]?.quantities ?? [];
    expect(quantity).toMatchObject({ list: { price: { amount: "1.5000", currency: "PLN" } }, purchasePrice: null, unitCost: null, netPrice: null });
  });

  it("has no list for a product with no supplier", () => {
    const [item] = orderCard(orderRow([itemRow([quantityRow(100)], { variant: null })])).items;
    expect(item).toMatchObject({ modelId: null, photo: null, quantities: [{ list: null, pricedBy: null }] });
  });
});

describe("sumOf", () => {
  const priced = (quantity: number, net: string) => quantityRow(quantity, { netPrice: decimal(net) });

  it("adds the products up by the client's kind", () => {
    const items = [itemRow([priced(100, "2")], { discountPercent: decimal("3") }), itemRow([priced(200, "1")], { discountPercent: decimal("3") })];
    expect(sumOf(orderRow(items))).toEqual({ sum: { net: "388.00", vat: "73.72", gross: "461.72" }, noSum: null });
    // The client's sample AN-1000: a person pays 2.38 and 1.19 a piece
    expect(sumOf(orderRow(items, { ...CLIENT, kind: "person", lastName: "Muster" }))).toEqual({ sum: { net: "388.00", vat: "73.72", gross: "461.72" }, noSum: null });
  });

  it("rounds a person's price a piece, which an organisation's is not", () => {
    const items = [itemRow([priced(1000, "0.15")])];
    expect(sumOf(orderRow(items)).sum).toEqual({ net: "150.00", vat: "28.50", gross: "178.50" });
    expect(sumOf(orderRow(items, { ...CLIENT, kind: "person", lastName: "Muster" })).sum).toEqual({ net: "151.26", vat: "28.74", gross: "180.00" });
  });

  it("has no sum while a product is offered for several quantities, lacks a price or there is none", () => {
    expect(sumOf(orderRow([]))).toEqual({ sum: null, noSum: "no-items" });
    expect(sumOf(orderRow([itemRow([priced(100, "2"), priced(200, "1")])]))).toEqual({ sum: null, noSum: "several-quantities" });
    expect(sumOf(orderRow([itemRow([priced(100, "2")]), itemRow([quantityRow(100)])]))).toEqual({ sum: null, noSum: "no-price" });
  });
});

// 250 pieces of the two offered at 2.00 and 1.80, less 3 %
const APPROVED: NonNullable<SummaryRow["approval"]> = {
  number: "AN-1001", quantities: [250], content: {
    client: { ...CLIENT }, vatPercent: "19.00",
    products: [{ discountPercent: "3.00", prices: [
      { quantity: 100, unitPrice: "2.00", discountAmount: "6.00", net: "194.00", gross: "230.86" },
      { quantity: 250, unitPrice: "1.80", discountAmount: "13.50", net: "436.50", gross: "519.44" },
    ] }],
  } as unknown as NonNullable<SummaryRow["approval"]>["content"],
};

describe("orderSummary", () => {
  it("has the sum approved in place of the one several quantities leave it without, and no other", () => {
    const given = { confirmations: [], deliveryNotes: [], invoices: [] };
    const offered = [itemRow([quantityRow(100, { netPrice: decimal("2") }), quantityRow(250, { netPrice: decimal("1.8") })])];
    const single = [itemRow([quantityRow(100, { netPrice: decimal("2") })])];
    const sums = (items: ItemRow[], approval: SummaryRow["approval"]) => orderSummary({ ...orderRow(items), ...given, approval }, "2027-01-20");
    expect(sums(offered, APPROVED)).toMatchObject({ sum: null, noSum: "several-quantities", approvedSum: { net: "436.50", vat: "82.94", gross: "519.44" } });
    expect(sums(offered, null)).toMatchObject({ noSum: "several-quantities", approvedSum: null });
    // Its own sum, and a price still missing, are of the order as it is now
    expect(sums(single, APPROVED)).toMatchObject({ sum: { gross: "238.00" }, approvedSum: null });
    expect(sums([itemRow([quantityRow(100)])], APPROVED)).toMatchObject({ noSum: "no-price", approvedSum: null });
  });

  it("names the first three products and counts them all", () => {
    const items = ["A", "B", "C", "D"].map((name) => itemRow([quantityRow(1)], { name }));
    expect(orderSummary({ ...orderRow(items), approval: null, confirmations: [], deliveryNotes: [], invoices: [] }, "2027-01-20")).toMatchObject({
      id: 12, products: ["A", "B", "C"], productsTotal: 4, sum: null, noSum: "no-price", approvedOffer: null, confirmation: null, deliveryNote: null, invoices: [],
    });
  });

  it("names the offer approved, the documents that hold and how each invoice is paid", () => {
    const invoices = [
      { number: "RE-1003", kind: "prepayment" as const, gross: new Prisma.Decimal("100"), dueOn: new Date("2027-01-19"), payments: [{ amount: new Prisma.Decimal("40") }] },
      // Nothing is left to pay after the whole sum was asked for before
      { number: "RE-1004", kind: "final" as const, gross: new Prisma.Decimal("0"), dueOn: new Date("2027-01-19"), payments: [] },
    ];
    const row = {
      ...orderRow([]), approval: APPROVED, confirmations: [{ number: "AB-1002" }], deliveryNotes: [{ number: "LI-1004" }], invoices,
    };
    expect(orderSummary(row, "2027-01-20")).toMatchObject({
      approvedOffer: "AN-1001", confirmation: "AB-1002", deliveryNote: "LI-1004",
      invoices: [{ number: "RE-1003", kind: "prepayment", state: "partly", isOverdue: true }, { number: "RE-1004", kind: "final", state: "nothing", isOverdue: false }],
    });
    // The last day to pay it is still in time
    expect(orderSummary(row, "2027-01-19").invoices.map(({ isOverdue }) => isOverdue)).toEqual([false, false]);
  });
});
