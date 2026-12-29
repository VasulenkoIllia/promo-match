import { describe, expect, it } from "vitest";
import { partnerRef, priceTermsOf } from "./supplier-codes.js";

describe("partnerRef", () => {
  it("reads the articles whose form is one supplier's of ours, and no other", () => {
    expect(partnerRef("MO1234-03")).toEqual({ source: "midocean", code: "MO1234-03" });
    expect(partnerRef("MO1234c-08-16G")).toEqual({ source: "midocean", code: "MO1234c-08-16G" });
    for (const code of ["IT1234-06", "KC1234-22", "AR1234-13"]) expect(partnerRef(code)).toEqual({ source: "midocean", code });
    expect(partnerRef("12345601")).toEqual({ source: "pfconcept", code: "12345601" });
    expect(partnerRef("91234-105")).toEqual({ source: "stricker", code: "91234-105" });
    for (const code of ["ABC-DEF-GHI", "123456789", "1234567", "P123.456", "912345-105", "MOBILE-1", ""]) {
      expect(partnerRef(code)).toBeNull();
    }
  });
});

describe("priceTermsOf", () => {
  it("takes the product's own terms, else the competitor's usual ones", () => {
    expect(priceTermsOf("competitor-b", "printed-net")).toBe("printed-net");
    expect(priceTermsOf("competitor-d", "unprinted-net")).toBe("unprinted-net");
    expect(priceTermsOf("competitor-c", "unprinted-print-required")).toBe("unprinted-print-required");
    expect(priceTermsOf("competitor-c", null)).toBe("unprinted-net");
    expect(priceTermsOf("competitor-g", null)).toBe("unprinted-net");
    // An import before the terms were kept, or a value this code does not know
    expect(priceTermsOf("competitor-b", null)).toBe("print-unknown-net");
    expect(priceTermsOf("competitor-e", "something-new")).toBe("all-in");
    expect(priceTermsOf("competitor-a", null)).toBe("page-quantity");
  });

  it("gives none for a supplier or a competitor it does not know", () => {
    expect(priceTermsOf("axpol", null)).toBeNull();
    expect(priceTermsOf("competitor-z", "all-in")).toBeNull();
  });
});
