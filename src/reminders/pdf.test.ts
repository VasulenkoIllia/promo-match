import { describe, expect, it } from "vitest";
import { drawnBy } from "../documents/drawn-fixture.js";
import { CLIENT, SELLER } from "../offers/offer-fixture.js";
import type { ReminderContent } from "./content.js";
import { renderReminder } from "./pdf.js";

const { kind, salutation, companyName, firstName, lastName, street, postalCode, city, country } = CLIENT;
const CONTENT: ReminderContent = {
  seller: SELLER, manager: "Erika Beispiel", client: { kind, salutation, companyName, firstName, lastName, street, postalCode, city, country }, clientNumber: "1000",
  invoiceNumber: "RE-1000", level: 1, gross: "452.20", paid: "100.00", left: "352.20",
};
const drawn = (change: Partial<ReminderContent> = {}, number: string | null = "RE-1000-1") =>
  drawnBy(() => renderReminder({ number, issuedOn: "2027-01-20", content: { ...CONTENT, ...change } }));

describe("renderReminder", () => {
  it("is a page with its number, the client, what the invoice asks for, what has come and the rest", async () => {
    const { pdf, texts } = await drawn();
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    for (const line of [
      "Zahlungserinnerung - Rechnung Nr. RE-1000", "Rechnungs-Nr.", "RE-1000-1", "Datum", "20.01.2027", "Ihre Kundennummer", "1000", "Erika Beispiel", "Gesamtbetrag der Rechnung",
      "452,20 EUR", "Bereits geleistete Zahlung", "100,00 EUR", "Verbleibende Restforderung", "352,20 EUR", "1/1",
      "Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland",
    ]) expect(texts).toContain(line);
    const all = texts.join("\n");
    for (const part of ["Sehr geehrter Herr Muster,", "ausstehenden Forderungen", "als gegenstandslos", "IBAN DE89 3704 0044 0532 0130 00"]) expect(all).toContain(part);
  });

  it("is called «Mahnung» from the second on, and a preview a draft", async () => {
    expect((await drawn({ level: 2 }, "RE-1000-2")).texts).toContain("Mahnung 1 - Rechnung Nr. RE-1000");
    expect((await drawn({ level: 3 }, "RE-1000-3")).texts).toContain("Mahnung 2 - Rechnung Nr. RE-1000");
    const { texts } = await drawn({ clientNumber: null }, null);
    expect(texts).toEqual(expect.arrayContaining(["Zahlungserinnerung (Entwurf) - Rechnung Nr. RE-1000", "Entwurf"]));
    expect(texts).not.toContain("Ihre Kundennummer");
  });
});
