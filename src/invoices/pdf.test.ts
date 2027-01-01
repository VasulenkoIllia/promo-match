import { describe, expect, it } from "vitest";
import { drawnBy } from "../documents/drawn-fixture.js";
import { ROW } from "../documents/paper.js";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { type InvoiceContent, invoiceContent, prepaymentContent, type PrepaymentContent } from "./content.js";
import { renderInvoice, renderPrepayment } from "./pdf.js";

const PRICED = [quantity(5, 1000, { markupPercent: null, netPrice: new Prisma.Decimal("2") })];
const from = (row: ReturnType<typeof orderRow>, pieces: number) =>
  ({ confirmationNumber: "AB-1000", offer: { number: "AN-1000", content: contentOf(row), quantities: [pieces] }, seller: SELLER, manager: "Erika Beispiel" });
const content = (row = orderRow(PRICED), pieces = 1000, paymentDays = 14, asked: PrepaymentContent | null = null): InvoiceContent => invoiceContent({
  ...from(row, pieces), deliveryNoteNumber: "LI-1000", prepayment: asked && { number: "RE-0999", issuedOn: "2026-12-20", content: asked },
  terms: { deliveredOn: "2026-12-30", paymentDays },
});
const asked = (percent: number, row = orderRow(PRICED), pieces = 1000, deliveredOn = "2027-01-20", paymentDays = 14): PrepaymentContent =>
  prepaymentContent({ ...from(row, pieces), terms: { percent, deliveredOn, paymentDays } });
const drawnBefore = (shown: PrepaymentContent, number: string | null = "RE-1000") =>
  drawnBy(() => renderPrepayment({ number, issuedOn: "2027-01-02", dueOn: "2027-01-16", content: shown }));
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
    for (const part of ["innerhalb von 14 Tagen", "bis zum 16.01.2027 fällig", "USt.-ID DE000000000", "IBAN DE89 3704 0044 0532 0130 00"]) expect(all).toContain(part);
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

const PERSON = { ...CLIENT, kind: "person", companyName: null } as const;

describe("renderPrepayment", () => {
  it("asks for a part with one row of no pieces, under the name the client's samples give it", async () => {
    const { pdf, texts } = await drawnBefore(asked(60));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "Teilrechnung Nr. RE-1000 aus Auftragsbestätigung AB-1000", "60 % Teilrechnung aus Auftragsbestätigung AB-1000", "pauschal", "1.164,00 EUR", "221,16 EUR", "1.385,16 EUR",
      "Ihre Kundennummer", "Umsatzsteuer 19 %", "Lieferdatum", "20.01.2027",
    ]) expect(texts).toContain(line);
    expect(texts.join("\n")).toContain("bis zum 16.01.2027 fällig");
    for (const line of ["Tasse", "1.000 Stk"]) expect(texts).not.toContain(line);
  });

  it("keeps a long number whole in its title and in its row", async () => {
    const { lines } = await drawnBefore({ ...asked(60), confirmationNumber: "TEST-AB-1008" }, "TEST-RE-1006");
    const texts = lines.map(({ text }) => text);
    expect(texts).toEqual(expect.arrayContaining(["Teilrechnung Nr. TEST-RE-1006 aus Auftragsbestätigung", "TEST-AB-1008", "Auftragsbestätigung TEST-AB-1008"]));
    expect(texts.filter((text) => text.endsWith("-"))).toEqual([]);
  });

  it("asks for all of it, and says that the goods wait for the money", async () => {
    const { texts } = await drawnBefore(asked(100, orderRow(PRICED, PERSON), 1000, "2027-01-20", 0), null);
    expect(texts).toEqual(expect.arrayContaining([
      "Abschlagsrechnung (Entwurf) aus Auftragsbestätigung AB-1000", "100 % Vorauszahlung gemäß Auftragsbestätigung AB-1000", "Lieferdatum", "20.01.2027", "2.308,60 EUR", "1.940,00 EUR",
    ]));
    const all = texts.join("\n");
    for (const part of ["Zahlbar sofort ohne Abzug. Die Lieferung erfolgt nach vollständigem Zahlungseingang.", "Der Rechnungsbetrag ist sofort fällig."]) expect(all).toContain(part);
  });
});

describe("a final invoice", () => {
  it("names its confirmation, takes off what was asked for before and says what is left", async () => {
    const { texts } = await drawn(content(orderRow(PRICED, PERSON), 1000, 14, asked(60, orderRow(PRICED, PERSON))));
    for (const line of [
      "Schlussrechnung Nr. RE-1000 aus Auftragsbestätigung AB-1000", "Tasse", "2.308,60 EUR", "Verrechnung der Teilrechnungen", "20.12.2026", "RE-0999", "19 %",
      "1.385,16 EUR", "Summe Teilrechnungen", "Summe Schlussrechnung brutto", "Summe Teilrechnungen brutto", "776,00 EUR", "zzgl. Umsatzsteuer 19 %", "147,44 EUR",
      "Verbleibende Restforderung brutto", "923,44 EUR",
    ]) expect(texts).toContain(line);
    expect(texts.join("\n")).toContain("bis zum 16.01.2027 fällig");
  });

  it("prints the whole number of the one before, on more lines where the column has no room for it", async () => {
    const shown = content(orderRow(PRICED), 1000, 14, asked(60));
    // The longest prefix the settings take, with no place to break it, and the longest number
    for (const number of ["TEST-RE-2027-1006", "RECHNUNGENFIRMA2027X999999998"]) {
      const { lines } = await drawn({ ...shown, prepayment: shown.prepayment && { ...shown.prepayment, number } });
      const start = lines.findIndex(({ text }) => text === "20.12.2026") + 1;
      const end = lines.findIndex(({ text }, index) => index > start && text === "19 %");
      const inCell = lines.slice(start, end);
      expect(inCell.map(({ text }) => text).join("")).toBe(number);
      // The row is as high as its number: the sum under it is a whole row lower than the last line
      const sum = lines.find(({ text }) => text === "Summe Teilrechnungen");
      expect((sum?.y ?? 0) - (inCell.at(-1)?.y ?? 0)).toBeCloseTo(ROW);
    }
  });

  it("says what is left on the first page while there is room, though the closing has none", async () => {
    const pagesOf = async (row: ReturnType<typeof orderRow>) => {
      const quantities = row.items.map(() => 1000);
      const shared = { ...from(row, 1000), offer: { number: "AN-1000", content: contentOf(row), quantities } };
      const before = prepaymentContent({ ...shared, terms: { percent: 60, deliveredOn: "2027-01-20", paymentDays: 14 } });
      const { lines } = await drawn(invoiceContent({
        ...shared, deliveryNoteNumber: "LI-1000", prepayment: { number: "RE-0999", issuedOn: "2026-12-20", content: before }, terms: { deliveredOn: "2026-12-30", paymentDays: 14 },
      }));
      const pageOf = (start: string) => lines.find(({ text }) => text.startsWith(start))?.page;
      return ["Summe Schlussrechnung", "Verbleibende Restforderung", "Zahlungsbedingungen", "Mit freundlichen"].map(pageOf);
    };
    const row = orderRow(PRICED);
    expect(await pagesOf(row)).toEqual([1, 1, 2, 2]);
    // No room for the table: it goes on whole
    const [item] = row.items;
    expect(await pagesOf({ ...row, items: item ? [1, 2, 3, 4].map((id) => ({ ...item, id })) : [] })).toEqual([2, 2, 2, 2]);
  });

  it("asks for nothing once the whole sum was asked for before, on one page", async () => {
    const { texts } = await drawn(content(orderRow(PRICED), 1000, 14, asked(100)));
    expect(texts).toContain("1/1");
    expect(texts).toEqual(expect.arrayContaining(["Verrechnung der Abschlagsrechnungen", "Summe Abschlagsrechnungen brutto", "0,00 EUR"]));
    for (const part of ["überweisen", "fällig", "Zahlungsbedingungen"]) expect(texts.join("\n")).not.toContain(part);
  });

  it("never shows a cost, a markup, a purchase price or the supplier, nor does the one before the delivery", async () => {
    const row = orderRow([quantity(5, 100)]);
    for (const { pdf, texts } of [await drawnBefore(asked(60, row, 100)), await drawn(content(row, 100, 14, asked(60, row, 100)))]) {
      const all = texts.join("\n");
      for (const secret of SECRETS) expect(all).not.toContain(secret);
      expect((all + pdf.toString("latin1")).toLowerCase()).not.toContain("geheimlieferant");
    }
  });
});
