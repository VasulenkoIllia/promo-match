import { describe, expect, it } from "vitest";
import { CLIENT, SELLER } from "../offers/offer-fixture.js";
import { addressLines, footerColumns, greeting } from "./german.js";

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
});
