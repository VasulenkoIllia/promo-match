import PDFDocument from "pdfkit";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS } from "./offer-fixture.js";
import { type OfferPaper, renderOffer } from "./pdf.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: "white" } }).jpeg().toBuffer();
const paper = (parts: Partial<OfferPaper> = {}): OfferPaper => ({
  number: "AN-1000", issuedOn: "2026-12-31", validUntil: "2027-01-14", content: contentOf(orderRow()), portrait: jpeg, pictures: [[jpeg, jpeg]], ...parts,
});

afterEach(() => {
  vi.restoreAllMocks();
});

// Every text put on paper, in the order it was drawn, and the pages there were
async function drawn(parts: Partial<OfferPaper> = {}) {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const pdf = await renderOffer(paper(parts));
  const texts = text.mock.calls.map(([line]) => String(line));
  text.mockRestore();
  return { pdf, texts, pages: texts.filter((line) => /^\d+\/\d+$/.test(line)) };
}

describe("renderOffer", () => {
  it("is a PDF with the number, the dates, the client, the prices and the sum", async () => {
    const { pdf, texts, pages } = await drawn({ content: contentOf(orderRow([quantity(5, 1000, net("2"))])), pictures: [[jpeg]] });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "AN-1000", "Angebot AN-1000", "31.12.2026", "14.01.2027", "6-8 Arbeitstage", "Erika Beispiel", "Sehr geehrter Herr Muster,", "1. Tasse", "1.000 Stk",
      "Einzelpreis netto", "2,00 EUR", "(Rabatt 3 %: 60,00 EUR)", "1.940,00 EUR", "2.308,60 EUR", "Umsatzsteuer 19 %",
    ]) expect(texts).toContain(line);
    expect(texts).toContain("Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland");
    // The client asked for this line
    expect(texts.join("\n")).toContain("Dieses Angebot ist bis einschließlich 14.01.2027 gültig.");
    expect(pages).toEqual(["1/1"]);
  });

  it("never shows a cost, a markup, a purchase price or the supplier", async () => {
    const { pdf, texts } = await drawn({ content: contentOf(orderRow([quantity(5, 100), quantity(6, 250)])) });
    const all = texts.join("\n");
    for (const secret of SECRETS) expect(all).not.toContain(secret);
    expect(all.toLowerCase()).not.toContain("geheimlieferant");
    // Nor beside the page: the links and the document's own details are not compressed
    expect(pdf.toString("latin1").toLowerCase()).not.toContain("geheimlieferant");
  });

  it("shows a person prices with VAT, and no sum of the order while there are several quantities", async () => {
    const person = { ...CLIENT, kind: "person", companyName: null } as const;
    const { texts } = await drawn({ content: contentOf(orderRow([quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))], person)) });
    expect(texts).toEqual(expect.arrayContaining(["Einzelpreis brutto", "2,38 EUR", "(Rabatt 3 %: 7,14 EUR)", "194,00 EUR", "230,86 EUR"]));
    expect(texts).not.toContain("Gesamtbetrag brutto");
    expect(texts).toContain("Bruttopreise inkl. 19 % Umsatzsteuer.");
  });

  it("says that a preview is a draft", async () => {
    const { texts } = await drawn({ number: null, portrait: null, pictures: [[]] });
    expect(texts).toEqual(expect.arrayContaining(["Entwurf", "Angebot (Entwurf)"]));
  });

  it("keeps the prices on the page of their product wherever on a page it starts", async () => {
    const content = contentOf(orderRow([quantity(6, 250, net("1.8"))]));
    const [first] = content.products;
    if (!first) throw new Error("no product");
    const product = { ...first, discountPercent: "0.00" };
    const addPage = vi.spyOn(PDFDocument.prototype, "addPage");
    const text = vi.spyOn(PDFDocument.prototype, "text");
    // By a line of 13 pt, over the end of the first page
    for (let lines = 1; lines < 15; lines += 1) {
      addPage.mockClear();
      text.mockClear();
      const above = { ...product, features: null, description: "Zeile\n".repeat(lines) };
      await renderOffer(paper({ content: { ...content, products: [above, { ...product, title: "Zweite" }] }, pictures: [[], [jpeg]] }));
      const orderOf = (line: string) => text.mock.invocationCallOrder[text.mock.calls.findLastIndex(([each]) => each === line)] ?? 0;
      const torn = addPage.mock.invocationCallOrder.filter((order) => order > orderOf("2. Zweite") && order < orderOf("250 Stk"));
      expect([lines, torn]).toEqual([lines, []]);
    }
  });

  it("numbers every page of a long one", async () => {
    const content = contentOf(orderRow(), { description: "Robuste Tasse mit Henkel. ".repeat(150) });
    const [product] = content.products;
    if (!product) throw new Error("no product");
    const { pages } = await drawn({ content: { ...content, products: Array.from({ length: 6 }, () => product) }, pictures: Array.from({ length: 6 }, () => [jpeg]) });
    expect(pages.length).toBeGreaterThan(5);
    expect(pages).toEqual(pages.map((_, index) => `${index + 1}/${pages.length}`));
  });
});
