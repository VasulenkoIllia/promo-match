import { describe, expect, it } from "vitest";
import { DocumentSettingsError } from "./errors.js";
import { isIban, parseSettingsChange } from "./settings.js";

// The example IBANs of the standard's own documentation, nobody's accounts
const EXAMPLE_IBAN = "DE89370400440532013000";

describe("isIban", () => {
  it("takes one whose check digits match and refuses a mistyped digit", () => {
    expect(isIban(EXAMPLE_IBAN)).toBe(true);
    expect(isIban("GB29NWBK60161331926819")).toBe(true);
    expect(isIban("DE89370400440532013001")).toBe(false);
    expect(isIban("DE98370400440532013000")).toBe(false);
    expect(isIban("DE89")).toBe(false);
  });
});

describe("parseSettingsChange", () => {
  it("tidies the texts, stores an IBAN and a BIC without spaces and leaves the absent ones absent", () => {
    expect(parseSettingsChange({ settings: { name: "  Muster   Shop ", owner: " ", iban: "de89 3704 0044 0532 0130 00", bic: "cobadeff xxx" } }))
      .toEqual({ settings: { name: "Muster Shop", owner: null, iban: EXAMPLE_IBAN, bic: "COBADEFFXXX" }, numbering: {} });
  });

  it("refuses a wrong IBAN, BIC, email or a percent with three decimals", () => {
    for (const settings of [{ iban: "DE89370400440532013001" }, { bic: "COBA" }, { email: "office" }, { markupPercent: 12.345 }, { vatPercent: 7.123 }]) {
      expect(() => parseSettingsChange({ settings })).toThrow(DocumentSettingsError);
    }
    expect(parseSettingsChange({ settings: { markupPercent: 12.35, vatPercent: 19 } }).settings).toEqual({ markupPercent: 12.35, vatPercent: 19 });
  });
});
