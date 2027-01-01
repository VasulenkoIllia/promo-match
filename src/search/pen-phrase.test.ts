import { describe, expect, it } from "vitest";
import { penPhrase } from "./pen-phrase.js";
import { readParsedQuery } from "./query-parse-contract.js";

describe("penPhrase", () => {
  it("leaves out the laser engraving asked of a pen, with the words that lead to it", () => {
    for (const [phrase, clean] of [
      ["aluminium pen with laser engraving", "aluminium pen"], ["aluminium pen laser engraved", "aluminium pen"],
      ["metal ballpoint pen, suitable for laser engraving, blue ink", "metal ballpoint pen, blue ink"],
      ["laser-engraved bamboo pen", "bamboo pen"], ["metal pens with laser engraved logo", "metal pens"],
      ["metal pen with a laser engraved logo", "metal pen"], ["metal pens with custom laser engraving", "metal pens"],
      ["metal pen with 360 laser engraving", "metal pen"], ["metal pen with 360° laser engraving", "metal pen"],
      ["metal pen with gift box and laser engraving", "metal pen with gift box"],
      ["metal pen (laser engraving)", "metal pen"], ["metal pen to be laser engraved", "metal pen"],
    ] as const) expect(penPhrase(phrase, ["laser"])).toBe(clean);
  });

  it("keeps a laser pointer, and every phrase of another product or without the technique", () => {
    for (const phrase of ["pen with laser pointer", "laser pointer pen", "power bank with laser engraving", "metal pencil case laser engraved",
      "bamboo pen drive with laser engraving", "pen box with laser engraving", "metal pen holder laser engraved"]) {
      expect(penPhrase(phrase, ["laser"])).toBe(phrase);
    }
    expect(penPhrase("pen with laser pointer, laser engraved", ["laser"])).toBe("pen with laser pointer");
    expect(penPhrase("pen with laser engraving", ["pad"])).toBe("pen with laser engraving");
    expect(penPhrase("pen with laser engraving", undefined)).toBe("pen with laser engraving");
  });

  it("holds for a reading kept before it, whose technique stays a condition", () => {
    const item = { phrase: "aluminium pen laser engraved", volumeMl: null, materials: [], sizeCm: null, printTechniques: ["laser"], sheets: null, gsm: null };
    const kept = JSON.stringify({ products: [item, { ...item, phrase: "aluminium pen" }], printTechniques: [], sharedCategories: [], colors: [], price: null });
    const read = readParsedQuery(kept, new Set());
    expect(read.products).toEqual(["aluminium pen"]);
    expect(read.conditions[0]?.printTechniques).toEqual(["laser"]);
  });
});
