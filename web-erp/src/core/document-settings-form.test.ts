import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { DocumentSettings } from "./document-settings-api";
import { checkedSettingsOf, documentSettingsErrorOf, freeNumbersOf, refusedFieldsOf, settingsDraftOf } from "./document-settings-form";
import { wordsIn } from "./words-fixture";

const uk = await wordsIn("uk");

const STORED: DocumentSettings = {
  settings: {
    name: "Muster Shop", owner: null, street: null, postalCode: null, city: null, country: null, phone: null, email: null,
    website: null, vatId: null, taxNumber: null, bankName: null, iban: null, bic: null, productionTime: null, vatPercent: 19,
    markupPercent: null, prepaymentPercent: 60, offerValidDays: 14, paymentDays: 14,
  },
  numbering: {
    client: { prefix: "", nextNumber: 1000 }, offer: { prefix: "AN-", nextNumber: 1000 },
    order_confirmation: { prefix: "AB-", nextNumber: 1000 }, delivery_note: { prefix: "LI-", nextNumber: 1000 },
    invoice: { prefix: "RE-", nextNumber: 1000 },
  },
};
const check = (typed: Partial<ReturnType<typeof settingsDraftOf>>) => checkedSettingsOf(STORED, { ...settingsDraftOf(STORED), ...typed });
const refusal = (detail: string, status = 400) => new ApiError({ kind: "status", status, detail });

describe("checkedSettingsOf", () => {
  it("has nothing to send while nothing is changed", () => {
    expect(check({ name: " Muster  Shop " })).toEqual({ change: {}, issues: {} });
  });

  it("sends only the fields changed, a comma as the decimal point, null for a text cleared", () => {
    expect(check({ name: "", markupPercent: "32,5", "invoice.nextNumber": "1017", "offer.prefix": "A-" })).toEqual({
      change: { settings: { name: null, markupPercent: 32.5 }, numbering: { invoice: { nextNumber: 1017 }, offer: { prefix: "A-" } } },
      issues: {},
    });
  });

  it("stops at a number that is missing, out of its bounds or not whole, and never sends it", () => {
    const { change, issues } = check({
      vatPercent: "", prepaymentPercent: "0", paymentDays: "1,5", offerValidDays: "x", "client.nextNumber": "", "offer.prefix": "A N",
      email: "office",
    });
    expect(change).toEqual({});
    expect(issues).toEqual({
      vatPercent: "number", prepaymentPercent: "number", paymentDays: "number", offerValidDays: "number",
      "client.nextNumber": "number", "offer.prefix": "prefix", email: "email",
    });
  });

  it("lets the markup go back to none", () => {
    const stored = { ...STORED, settings: { ...STORED.settings, markupPercent: 30 } };
    expect(checkedSettingsOf(stored, { ...settingsDraftOf(stored), markupPercent: " " }))
      .toEqual({ change: { settings: { markupPercent: null } }, issues: {} });
  });
});

describe("refusedFieldsOf", () => {
  it("finds the field the server names", () => {
    expect(refusedFieldsOf(refusal("iban: the check digits do not match"))).toEqual({ iban: "iban" });
    expect(refusedFieldsOf(refusal("client: number 1009 is given already, go on from 1010 or above"))).toEqual({ "client.nextNumber": "taken" });
  });

  it("names none for any other failure", () => {
    expect(refusedFieldsOf(refusal("body must have required property 'settings'"))).toEqual({});
    expect(refusedFieldsOf(refusal("iban: x", 500))).toEqual({});
    expect(refusedFieldsOf(new Error("iban: x"))).toEqual({});
  });
});

describe("documentSettingsErrorOf", () => {
  it("leaves the server's own line out where the field says what is wrong", () => {
    expect(documentSettingsErrorOf(refusal("iban: the check digits do not match")).detail).toBeNull();
    expect(documentSettingsErrorOf(refusal("body must be object")).detail).toBe("body must be object");
  });

  it("says from which number to go on", () => {
    const taken = documentSettingsErrorOf(refusal("client: number K-1009 is given already, go on from 1010 or above"));
    expect([taken.message(uk), taken.detail]).toEqual(["Не збережено. Такий номер уже видано, вільні від 1010.", null]);
  });

  it("names every series refused at once, each with its free number", () => {
    const taken = refusal("client: number 1009 is given already, go on from 1010 or above\ninvoice: number RE-1004 is given already, go on from 1005 or above");
    expect(refusedFieldsOf(taken)).toEqual({ "client.nextNumber": "taken", "invoice.nextNumber": "taken" });
    expect(freeNumbersOf(taken)).toEqual({ client: "1010", invoice: "1005" });
    const text = documentSettingsErrorOf(taken);
    expect([text.message(uk), text.detail]).toEqual([
      "Не збережено. Такі номери вже видано. Вільні: Номер клієнта (Kundennummer) від 1010; Рахунок (Rechnung) від 1005.", null,
    ]);
  });

  it("keeps the server's line of a series refused for another reason", () => {
    expect(documentSettingsErrorOf(refusal("client: give the prefix, empty for none")).detail).toBe("client: give the prefix, empty for none");
  });
});
