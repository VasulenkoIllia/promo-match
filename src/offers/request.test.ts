import { describe, expect, it } from "vitest";
import { addressLines, footerColumns, greeting } from "./german.js";
import { CLIENT, SELLER } from "./offer-fixture.js";
import { dayAfter, parseTerms, parseTextChange, today } from "./request.js";

const VERSION = "2026-12-31T11:00:00.000Z";

describe("parseTerms", () => {
  const terms = (validUntil: string | null, productionTime: string | null = null) => parseTerms({ validUntil, productionTime, version: VERSION }, "2026-12-31");
  it("takes a day from today to a year ahead", () => {
    expect(terms("2026-12-31", "  6-8   Arbeitstage ")).toEqual({ issuedOn: "2026-12-31", validUntil: "2026-12-31", productionTime: "6-8 Arbeitstage" });
    expect(terms("2027-12-31", " ")).toMatchObject({ validUntil: "2027-12-31", productionTime: null });
  });
  it("refuses a day past, too far or that is none", () => {
    for (const day of ["2026-12-30", "2028-01-01", "2027-02-30", "2027-13-01", null]) expect(() => terms(day)).toThrow("validUntil: ");
  });
  it("counts days over a month's end, today being Berlin's", () => {
    expect(dayAfter("2026-12-31", 14)).toBe("2027-01-14");
    expect([today(new Date("2026-12-31T22:59:00Z")), today(new Date("2026-12-31T23:00:00Z"))]).toEqual(["2026-12-31", "2027-01-01"]);
  });
});

describe("parseTextChange", () => {
  it("tidies a text, keeps its lines, and tells one left out from one put back", () => {
    expect(parseTextChange({ description: " Eins \r\n\n\n Zwei ", features: "  ", printNote: null })).toEqual({ description: "Eins\n\nZwei", features: "", printNote: null });
  });
  it("refuses a product without a name and a link to no page", () => {
    expect(() => parseTextChange({ title: " " })).toThrow("title: ");
    for (const link of ["javascript:alert(1)", "example.test", "https://user:pass@example.test/", "file:///etc/passwd"]) {
      expect(() => parseTextChange({ link })).toThrow("link: ");
    }
    expect(parseTextChange({ link: "https://example.test/tasse" })).toEqual({ link: "https://example.test/tasse" });
    // As a browser opens it: broken in the client's PDF as typed
    expect(parseTextChange({ link: "https:example.test/ta\nsse" })).toEqual({ link: "https://example.test/tasse" });
    expect(() => parseTextChange({ link: `https://example.test/${"ö".repeat(200)}` })).toThrow("link: too long");
  });
});

describe("the German of an offer", () => {
  it("greets by name only a person whose address is known", () => {
    expect(greeting({ ...CLIENT, salutation: "ms", lastName: "Muster" })).toBe("Sehr geehrte Frau Muster,");
    expect(greeting({ ...CLIENT, salutation: null })).toBe("Sehr geehrte Damen und Herren,");
    expect(greeting({ ...CLIENT, lastName: null })).toBe("Sehr geehrte Damen und Herren,");
  });
  it("leaves out what the client and the settings do not have", () => {
    expect(addressLines({ ...CLIENT, kind: "person", companyName: null, salutation: null, street: null, city: null, postalCode: null })).toEqual(["Max Muster", "Deutschland"]);
    expect(footerColumns({ ...SELLER, phone: null, bankName: null, iban: null, bic: null })).toMatchObject([{}, ["E-Mail info@example.test", "Web example.test"], {}, []]);
  });
});
