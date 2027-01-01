import { describe, expect, it } from "vitest";
import { CLIENT, SELLER } from "../offers/offer-fixture.js";
import { addressLines, footerColumns, greeting, otherAddress, paymentLines } from "./german.js";

describe("the German of a document", () => {
  it("greets by name only a person whose address is known", () => {
    expect(greeting({ ...CLIENT, salutation: "ms", lastName: "Muster" })).toBe("Sehr geehrte Frau Muster,");
    expect(greeting({ ...CLIENT, salutation: null })).toBe("Sehr geehrte Damen und Herren,");
    expect(greeting({ ...CLIENT, lastName: null })).toBe("Sehr geehrte Damen und Herren,");
  });
  it("leaves out what the client and the settings do not have", () => {
    expect(addressLines({ ...CLIENT, kind: "person", companyName: null, salutation: null, street: null, city: null, postalCode: null })).toEqual(["Max Muster", "Deutschland"]);
    expect(footerColumns({ ...SELLER, phone: null, bankName: null, iban: null, bic: null })).toMatchObject([{}, ["E-Mail info@example.test", "Web example.test"], {}, []]);
  });
  it("prints the IBAN in groups of four, whatever its length", () => {
    const ibanOf = (iban: string) => footerColumns({ ...SELLER, iban })[3]?.[1];
    expect(ibanOf("DE89370400440532013000")).toBe("IBAN DE89 3704 0044 0532 0130 00");
    expect(ibanOf("AT611904300234573201")).toBe("IBAN AT61 1904 3002 3457 3201");
  });
  it("names an address to deliver to only where it is not the client's own", () => {
    expect(otherAddress("Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland", CLIENT)).toBeNull();
    expect([otherAddress("Lager 5\n54321 Hafen", CLIENT), otherAddress(null, CLIENT)]).toEqual(["Lager 5\n54321 Hafen", null]);
  });
  it("asks for the payment within so many days, or at once", () => {
    expect(paymentLines(14, "2027-01-15")).toEqual([
      "Zahlungsbedingungen: Zahlung innerhalb von 14 Tagen ab Rechnungseingang ohne Abzüge.", "",
      "Bitte überweisen Sie den Rechnungsbetrag unter Angabe der Rechnungsnummer auf das unten angegebene Konto.",
      "Der Rechnungsbetrag ist bis zum 15.01.2027 fällig.",
    ]);
    expect(paymentLines(1, "2027-01-02")[0]).toContain("innerhalb von 1 Tag ab");
    expect(paymentLines(0, "2027-01-01")).toEqual([
      "Zahlungsbedingungen: Zahlbar sofort ohne Abzug.", "", expect.any(String), "Der Rechnungsbetrag ist sofort fällig.",
    ]);
  });
});
