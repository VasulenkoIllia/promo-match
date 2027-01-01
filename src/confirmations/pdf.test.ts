import PDFDocument from "pdfkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnBy } from "../documents/drawn-fixture.js";
import type { PricedProduct } from "../documents/product-table.js";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { type ConfirmationContent, confirmationContent } from "./content.js";
import { renderConfirmation } from "./pdf.js";
import type { DeliveryTerms } from "./request.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const TERMS: DeliveryTerms = { deliveryTime: "10 Arbeitstage", deliveryAddress: "Lager 5\n54321 Hafen", comment: "Bitte vor 12 Uhr anliefern." };

function content(row = orderRow([quantity(5, 1000, net("2"))]), terms = TERMS, quantities = [1000]): ConfirmationContent {
  return confirmationContent({
    offer: { number: "AN-1000", content: contentOf(row, { printNote: "Tampondruck\n1-farbig" }), quantities }, seller: SELLER, manager: "Erika Beispiel", terms,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

// Every text put on paper, in the order it was drawn, and the pages there were
async function drawn(shown: ConfirmationContent, number: string | null = "AB-1000") {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const pdf = await renderConfirmation({ number, issuedOn: "2027-01-02", content: shown });
  const texts = text.mock.calls.map(([line]) => String(line));
  text.mockRestore();
  return { pdf, texts, pages: texts.filter((line) => /^\d+\/\d+$/.test(line)) };
}

describe("renderConfirmation", () => {
  it("is a PDF with its number, its offer, the client, what is ordered, the sum and the delivery", async () => {
    const { pdf, texts, pages } = await drawn(content());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "AB-1000", "Auftragsbestätigung Nr. AB-1000 aus Angebot AN-1000", "02.01.2027", "10 Arbeitstage", "Erika Beispiel", "Sehr geehrter Herr Muster,", "1.",
      "Tasse", "1.000 Stk", "2,00 EUR", "(Rabatt 3 %: 60,00 EUR)", "1.940,00 EUR", "Umsatzsteuer 19 %", "368,60 EUR", "2.308,60 EUR", "Lieferadresse",
      "Lager 5\n54321 Hafen", "Bitte vor 12 Uhr anliefern.",
      // What tells one colour of a product from another, and how it is printed
      "Material: Keramik; Maße: 8 x 9 cm; Farbe: weiß; Volumen: 300 ml; Gewicht: 312,5 g\nDruck: Tampondruck; 1-farbig",
    ]) expect(texts).toContain(line);
    expect(texts).toContain("Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland");
    expect(pages).toEqual(["1/1"]);
  });

  it("keeps a long number whole in its title", async () => {
    const shown = { ...content(), offerNumber: "TEST-AN-1004" };
    const { lines } = await drawnBy(() => renderConfirmation({ number: "TEST-AB-1005", issuedOn: "2027-01-02", content: shown }));
    const texts = lines.map(({ text }) => text);
    expect(texts).toEqual(expect.arrayContaining(["Auftragsbestätigung Nr. TEST-AB-1005 aus Angebot", "TEST-AN-1004"]));
  });

  it("leaves out the delivery the user has not set", async () => {
    const { texts } = await drawn(content(undefined, { deliveryTime: null, deliveryAddress: null, comment: null }));
    expect(texts.filter((line) => line.startsWith("Liefer"))).toEqual([]);
  });

  it("shows a person the prices with VAT", async () => {
    const { texts } = await drawn(content(orderRow([quantity(5, 1000, net("2"))], { ...CLIENT, kind: "person", companyName: null })));
    expect(texts).toEqual(expect.arrayContaining(["2,38 EUR", "(Rabatt 3 %: 71,40 EUR)", "2.308,60 EUR", "1.940,00 EUR", "368,60 EUR"]));
  });

  it("never shows a cost, a markup, a purchase price or the supplier", async () => {
    const { pdf, texts } = await drawn(content(orderRow([quantity(5, 100)]), TERMS, [100]));
    const all = texts.join("\n");
    for (const secret of SECRETS) expect(all).not.toContain(secret);
    expect(all.toLowerCase()).not.toContain("geheimlieferant");
    // Nor beside the page: the document's own details are not compressed
    expect(pdf.toString("latin1").toLowerCase()).not.toContain("geheimlieferant");
  });

  it("says that a preview is a draft", async () => {
    const { texts } = await drawn(content(), null);
    expect(texts).toEqual(expect.arrayContaining(["Entwurf", "Auftragsbestätigung (Entwurf) aus Angebot AN-1000"]));
  });

  it("goes on over pages with the header on each and no product torn apart", async () => {
    const shown = content();
    const [product] = shown.products;
    if (!product) throw new Error("no product");
    const addPage = vi.spyOn(PDFDocument.prototype, "addPage");
    const many = Array.from({ length: 50 }, (_, index): PricedProduct => ({ ...product, title: `Artikel ${index + 1}` }));
    const text = vi.spyOn(PDFDocument.prototype, "text");
    await renderConfirmation({ number: "AB-1000", issuedOn: "2027-01-02", content: { ...shown, products: many } });
    const lines = text.mock.calls.map(([line], index) => ({ line: String(line), order: text.mock.invocationCallOrder[index] ?? 0 }));
    const pageStarts = addPage.mock.invocationCallOrder;
    const orderOf = (line: string) => lines.find((each) => each.line === line)?.order ?? 0;
    expect(pageStarts.length).toBeGreaterThan(2);
    for (let place = 1; place <= 50; place += 1) {
      // From its place to the details under its title
      const start = orderOf(`${place}.`);
      const end = lines.find(({ line, order }) => order > start && line.startsWith("Material:"))?.order ?? 0;
      expect([place, pageStarts.filter((order) => order > start && order < end)]).toEqual([place, []]);
    }
    const numbers = lines.filter(({ line }) => /^\d+\/\d+$/.test(line)).length;
    // The last page may hold the sum alone
    expect(lines.filter(({ line }) => line === "Beschreibung").length).toBeGreaterThanOrEqual(numbers - 1);
  });
});
