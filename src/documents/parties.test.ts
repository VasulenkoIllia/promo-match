import { describe, expect, it } from "vitest";
import { SELLER } from "../offers/offer-fixture.js";
import { missingForInvoice, missingParties } from "./parties.js";

describe("what a document does not go out without", () => {
  it("is our name and the user's, and for an invoice our address, a tax number and the IBAN too", () => {
    expect([missingParties(SELLER, "Erika Beispiel"), missingForInvoice(SELLER, "Erika Beispiel")]).toEqual([[], []]);
    expect(missingParties({ name: null }, null)).toEqual(["no-seller", "no-manager"]);
    expect(missingForInvoice({ ...SELLER, street: null, vatId: null, taxNumber: null, iban: null }, null))
      .toEqual(["no-manager", "no-address", "no-tax-number", "no-iban"]);
    for (const key of ["street", "postalCode", "city"] as const) expect(missingForInvoice({ ...SELLER, [key]: null }, "E")).toEqual(["no-address"]);
  });
  it("is one tax number of the two", () => {
    for (const key of ["vatId", "taxNumber"] as const) expect(missingForInvoice({ ...SELLER, [key]: null }, "E")).toEqual([]);
  });
});
