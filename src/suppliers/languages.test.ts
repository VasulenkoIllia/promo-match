import { describe, expect, it } from "vitest";
import { Checks } from "./checks.js";
import { FeedError } from "./errors.js";
import { addGerman, colorsBySku, type ModelTexts } from "./languages.js";
import type { ModelInput, VariantInput } from "./types.js";

const variant = (sku: string, color: string): VariantInput => ({
  sku, externalId: null, ean: null, color: { en: color }, colorCode: null, colorGroup: null, size: null, status: null,
  offer: null, printing: null, attributes: {}, prices: [], stock: null,
});
const model = (code: string): ModelInput => ({
  code, externalId: null, name: { en: `Mug ${code}` }, description: { en: `A mug ${code}` }, category: { en: ["Home", "Mugs"] },
  categoryCode: null, material: { en: "Ceramic" }, brand: null, dimensions: null, specFields: { volume: null, texts: [] },
  weightGrams: null, countryOfOrigin: null, printing: null, printTechniques: [], attributes: {}, photos: [],
  variants: [variant(`${code}-01`, "black")],
});
const texts = (code: string, overrides: Partial<ModelTexts> = {}): ModelTexts => ({
  name: `Tasse ${code}`, description: `Eine Tasse ${code}`, material: "Keramik", path: ["Zuhause", "Tassen"],
  colors: new Map([[`${code}-01`, "schwarz"]]), ...overrides,
});
const codes = (count: number) => Array.from({ length: count }, (_, index) => `M${String(index + 1).padStart(3, "0")}`);
const germanOf = (list: string[], overrides: Partial<ModelTexts> = {}) => new Map(list.map((code) => [code, texts(code, overrides)]));

describe("addGerman", () => {
  it("adds the German texts beside the English ones, leaving the models it was given as they were", () => {
    const models = [model("M001")];
    const { models: [mug], warnings } = addGerman(models, germanOf(["M001"]), new Checks());
    expect(mug).toMatchObject({
      name: { en: "Mug M001", de: "Tasse M001" }, description: { en: "A mug M001", de: "Eine Tasse M001" },
      material: { en: "Ceramic", de: "Keramik" }, category: { en: ["Home", "Mugs"], de: ["Zuhause", "Tassen"] },
    });
    expect(mug?.variants[0]?.color).toEqual({ en: "black", de: "schwarz" });
    expect(models[0]?.name).toEqual({ en: "Mug M001" });
    expect(warnings).toEqual([]);
  });

  it("keeps the English path when the German one has another length, and counts each field the German lacks", () => {
    const checks = new Checks();
    const german = new Map([
      ["M001", texts("M001", { path: ["Zuhause"], description: "", colors: new Map([["M001-99", "rot"]]) })],
      ["M002", texts("M002", { material: null, path: [] })],
      ["X999", texts("X999")],
    ]);
    const { models: [first, second] } = addGerman([model("M001"), model("M002")], german, checks);
    expect(first?.category).toEqual({ en: ["Home", "Mugs"] });
    expect(first?.variants[0]?.color).toEqual({ en: "black" });
    expect(second?.category).toEqual({ en: ["Home", "Mugs"] });
    expect(checks.counts).toEqual({
      "German records without an English model": 1, "models whose German category path has another length than the English one": 1,
      "models without a German description": 1, "German variants without an English one": 1, "variants without a German colour": 1,
      "models without a German material": 1, "models without a German category path": 1,
    });
  });

  it("warns when more than a few models have no German texts", () => {
    const all = codes(50);
    const { warnings } = addGerman(all.map(model), germanOf(all.slice(2)), new Checks());
    expect(warnings).toEqual(["2 of 50 models have no German texts"]);
  });

  it("stops before anything is written when the German file matches too few models: wrong codes or a cut file", () => {
    const all = codes(100);
    expect(() => addGerman(all.map(model), germanOf(all.slice(0, 70)), new Checks())).toThrow(FeedError);
    expect(() => addGerman(all.map(model), germanOf(all.slice(0, 70)), new Checks())).toThrow("30 of 100 models have none");
    // A few gone from a small catalogue are no sign of it
    expect(() => addGerman(codes(10).map(model), germanOf(codes(10).slice(0, 5)), new Checks())).not.toThrow();
  });

  it("stops on a file whose descriptions are mostly the English ones: the API ignored the language", () => {
    const all = codes(30);
    const untranslated = new Map(all.map((code) => [code, texts(code, { description: `A mug ${code}` })]));
    expect(() => addGerman(all.map(model), untranslated, new Checks())).toThrow("30 of 30 descriptions are the English ones");
    const checks = new Checks();
    const someSame = new Map(all.map((code, index) => [code, texts(code, index < 3 ? { description: `A mug ${code}` } : {})]));
    addGerman(all.map(model), someSame, checks);
    expect(checks.counts["models whose German description is the English one"]).toBe(3);
  });
});

describe("colorsBySku", () => {
  it("keeps the first colour of a repeated SKU, as the English reading keeps the first variant", () => {
    expect(colorsBySku([{ sku: "A-1", color: "rot" }, { sku: " A-1 ", color: "blau" }, { sku: "", color: "grün" }], "sku", "color"))
      .toEqual(new Map([["A-1", "rot"]]));
  });
});
