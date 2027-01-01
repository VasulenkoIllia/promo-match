import { describe, expect, it } from "vitest";
import { drawnBy } from "../documents/drawn-fixture.js";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { type InvoiceContent, invoiceContent } from "./content.js";
import { renderInvoice } from "./pdf.js";

const PRICED = [quantity(5, 1000, { markupPercent: null, netPrice: new Prisma.Decimal("2") })];
const content = (row = orderRow(PRICED), pieces = 1000, paymentDays = 14): InvoiceContent => invoiceContent({
  deliveryNoteNumber: "LI-1000", offer: { number: "AN-1000", content: contentOf(row), quantities: [pieces] }, seller: SELLER, manager: "Erika Beispiel",
  terms: { deliveredOn: "2026-12-30", paymentDays },
});
const drawn = (shown: InvoiceContent, number: string | null = "RE-1000", dueOn = "2027-01-16") =>
  drawnBy(() => renderInvoice({ number, issuedOn: "2027-01-02", dueOn, content: shown }));

describe("renderInvoice", () => {
  it("is a PDF with its number, its delivery note, the client, the prices, the sum and when to pay", async () => {
    const { pdf, texts } = await drawn(content());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "Rechnungs-Nr.", "RE-1000", "Rechnung Nr. RE-1000 aus Lieferschein LI-1000", "Rechnungsdatum", "02.01.2027", "Lieferdatum", "30.12.2026", "Ihre Kundennummer",
      "1000", "Erika Beispiel", "Tasse", "1.000 Stk", "2,00 EUR", "(Rabatt 3 %: 60,00 EUR)", "1.940,00 EUR", "Umsatzsteuer 19 %", "368,60 EUR", "2.308,60 EUR",
      "Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland", "1/1",
    ]) expect(texts).toContain(line);
    const all = texts.join("\n");
    for (const part of ["innerhalb von 14 Tagen", "bis zum 16.01.2027 fällig", "USt.-ID DE000000000", "IBAN DE89370400440532013000"]) expect(all).toContain(part);
  });

  it("shows a person the prices with VAT, and asks for the money at once where no days are given", async () => {
    const { texts } = await drawn(content(orderRow(PRICED, { ...CLIENT, kind: "person", companyName: null }), 1000, 0), "RE-1001", "2027-01-02");
    expect(texts).toEqual(expect.arrayContaining(["2,38 EUR", "(Rabatt 3 %: 71,40 EUR)", "2.308,60 EUR", "1.940,00 EUR", "368,60 EUR"]));
    expect(texts.join("\n")).toContain("Zahlbar sofort ohne Abzug.");
  });

  it("never shows a cost, a markup, a purchase price or the supplier", async () => {
    const { pdf, texts } = await drawn(content(orderRow([quantity(5, 100)]), 100));
    const all = texts.join("\n");
    for (const secret of SECRETS) expect(all).not.toContain(secret);
    expect((all + pdf.toString("latin1")).toLowerCase()).not.toContain("geheimlieferant");
  });

  it("says that a preview is a draft, and leaves out a client number it does not have", async () => {
    const { texts } = await drawn({ ...content(), clientNumber: null }, null);
    expect(texts).toEqual(expect.arrayContaining(["Entwurf", "Rechnung (Entwurf) aus Lieferschein LI-1000"]));
    expect(texts).not.toContain("Ihre Kundennummer");
  });
});
