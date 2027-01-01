import { describe, expect, it } from "vitest";
import { drawnBy } from "../documents/drawn-fixture.js";
import { Prisma } from "../generated/prisma/client.js";
import { contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { type DeliveryNoteContent, deliveryNoteContent } from "./content.js";
import { renderDeliveryNote } from "./pdf.js";

const ROW = orderRow([quantity(5, 1000, { markupPercent: null, netPrice: new Prisma.Decimal("2") })]);
const content = (row = ROW, deliveryAddress: string | null = "Lager 5\n54321 Hafen", pieces = 1000): DeliveryNoteContent => deliveryNoteContent({
  confirmationNumber: "AB-1000", offer: { number: "AN-1000", content: contentOf(row, { printNote: "Tampondruck\n1-farbig" }), quantities: [pieces] }, seller: SELLER,
  manager: "Erika Beispiel", deliveryAddress,
});
const drawn = (shown: DeliveryNoteContent, number: string | null = "LI-1000") =>
  drawnBy(() => renderDeliveryNote({ number, issuedOn: "2027-01-02", content: shown }));

describe("renderDeliveryNote", () => {
  it("is a PDF with its number, its confirmation, the client, what is delivered and where", async () => {
    const { pdf, texts } = await drawn(content());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "Lieferschein-Nr.", "LI-1000", "Lieferschein Nr. LI-1000 aus Auftragsbestätigung AB-1000", "02.01.2027", "Erika Beispiel", "1.", "Tasse", "1.000 Stk",
      "Material: Keramik; Maße: 8 x 9 cm; Farbe: weiß; Volumen: 300 ml; Gewicht: 312,5 g\nDruck: Tampondruck; 1-farbig", "Lieferadresse", "Lager 5\n54321 Hafen",
      "Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland", "1/1",
    ]) expect(texts).toContain(line);
  });

  it("names no price, VAT or sum, nor a cost, a markup or the supplier", async () => {
    const { pdf, texts } = await drawn(content(orderRow([quantity(5, 100)]), null, 100));
    const all = texts.join("\n");
    expect(all).not.toMatch(/EUR|€|%|preis|betrag|steuer \d|Rabatt/i);
    for (const secret of SECRETS) expect(all).not.toContain(secret);
    expect((all + pdf.toString("latin1")).toLowerCase()).not.toContain("geheimlieferant");
    expect(texts).not.toContain("Lieferadresse");
  });

  it("says that a preview is a draft", async () => {
    const { texts } = await drawn(content(), null);
    expect(texts).toEqual(expect.arrayContaining(["Entwurf", "Lieferschein (Entwurf) aus Auftragsbestätigung AB-1000"]));
  });
});
