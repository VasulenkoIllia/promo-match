import { describe, expect, it } from "vitest";
import type { ClientEntry } from "./clients-api";
import { clientChangeOf, clientDraftOf, clientIssuesOf, clientName, contactName } from "./clients-form";

const COMPANY: ClientEntry = {
  id: 5, number: "1009", kind: "organisation", salutation: "ms", companyName: "Muster GmbH", firstName: "Anna", lastName: "Muster",
  street: null, postalCode: null, city: "Berlin", country: null, phone: null, email: null, website: null, isArchived: false,
};

describe("clientChangeOf", () => {
  it("sends a new client's kind and the fields filled in", () => {
    const draft = { ...clientDraftOf(null), companyName: " Muster   GmbH ", city: "  " };
    expect(clientChangeOf(null, draft)).toEqual({ kind: "organisation", companyName: "Muster GmbH" });
  });

  it("sends only what changed, null for a field cleared, nothing for spaces alone", () => {
    const draft = { ...clientDraftOf(COMPANY), city: "", phone: "030 1", firstName: " Anna " };
    expect(clientChangeOf(COMPANY, draft)).toEqual({ city: null, phone: "030 1" });
  });

  it("leaves the organisation out once the client is a person", () => {
    expect(clientChangeOf(COMPANY, { ...clientDraftOf(COMPANY), kind: "person", companyName: "Other" })).toEqual({ kind: "person" });
  });
});

describe("clientIssuesOf", () => {
  it("asks for the name the kind goes by, and for an email that is one", () => {
    const empty = clientDraftOf(null);
    expect(clientIssuesOf(empty)).toEqual(["companyName"]);
    expect(clientIssuesOf({ ...empty, kind: "person", email: "anna" })).toEqual(["lastName", "email"]);
    expect(clientIssuesOf({ ...empty, companyName: "Muster GmbH", email: "anna@example.com" })).toEqual([]);
  });
});

describe("clientName", () => {
  it("is the organisation's, with its contact apart, or the person's", () => {
    expect([clientName(COMPANY), contactName(COMPANY)]).toEqual(["Muster GmbH", "Anna Muster"]);
    expect([clientName({ ...COMPANY, kind: "person" }), contactName({ ...COMPANY, kind: "person" })]).toEqual(["Anna Muster", null]);
    expect(contactName({ ...COMPANY, firstName: null, lastName: null })).toBeNull();
  });
});
