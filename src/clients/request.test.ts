import { describe, expect, it } from "vitest";
import { ClientInputError } from "./errors.js";
import { type ClientFields, clientFieldsOf, parseClientChange, parseClientsQuery } from "./request.js";

const PERSON: ClientFields = {
  kind: "person", salutation: "ms", companyName: null, firstName: "Anna", lastName: "Muster", street: null, postalCode: null,
  city: null, country: null, phone: null, email: null, website: null,
};

describe("parseClientsQuery", () => {
  it("splits the text into words, once each, and shows the first page without the archive", () => {
    expect(parseClientsQuery({ text: "  Anna MUSTER anna " })).toEqual({ words: ["anna", "muster"], isArchivedShown: false, page: 1 });
    expect(parseClientsQuery({})).toEqual({ words: [], isArchivedShown: false, page: 1 });
  });

  it("refuses more words than it looks for", () => {
    expect(() => parseClientsQuery({ text: "a b c d e f" })).toThrow(ClientInputError);
  });
});

describe("parseClientChange", () => {
  it("tidies the texts, makes a blank one empty and leaves an absent one absent", () => {
    expect(parseClientChange({ lastName: "  von   Muster ", city: "  ", phone: null, isArchived: true }))
      .toEqual({ fields: { lastName: "von Muster", city: null, phone: null }, isArchived: true });
  });

  it("refuses what is not an email, without repeating it", () => {
    expect(() => parseClientChange({ email: "anna.example" })).toThrow("the email is not an email address");
    expect(parseClientChange({ email: " anna@example.com " }).fields.email).toBe("anna@example.com");
  });
});

describe("clientFieldsOf", () => {
  it("fills a new client's other fields with none", () => {
    expect(clientFieldsOf(null, { kind: "organisation", companyName: "Muster GmbH" })).toEqual({
      ...PERSON, kind: "organisation", companyName: "Muster GmbH", salutation: null, firstName: null, lastName: null,
    });
  });

  it("puts a change over the client and keeps the rest", () => {
    expect(clientFieldsOf(PERSON, { city: "Berlin" })).toEqual({ ...PERSON, city: "Berlin" });
  });

  it("asks an organisation for its name and a person for the last name", () => {
    expect(() => clientFieldsOf(null, { kind: "organisation", lastName: "Muster" })).toThrow(ClientInputError);
    expect(() => clientFieldsOf(null, { kind: "person", companyName: "Muster GmbH" })).toThrow(ClientInputError);
    expect(() => clientFieldsOf(PERSON, { lastName: null })).toThrow(ClientInputError);
    expect(() => clientFieldsOf(PERSON, { kind: "organisation" })).toThrow(ClientInputError);
  });

  it("drops the organisation's name of a client that becomes a person", () => {
    const company: ClientFields = { ...PERSON, kind: "organisation", companyName: "Muster GmbH" };
    expect(clientFieldsOf(company, { kind: "person" })).toEqual(PERSON);
  });

  it("refuses an organisation's name for a person rather than losing it", () => {
    expect(() => clientFieldsOf(PERSON, { companyName: "Muster GmbH" })).toThrow(ClientInputError);
  });
});
