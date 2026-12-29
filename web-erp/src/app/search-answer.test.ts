import { describe, expect, it } from "vitest";
import { isSearchResponse, isSearchResult, searchAnswerProblem } from "./search-answer";

// As src/search/routes.ts sends it, with the fields the screen does not read too
const result = () => ({
  rank: 1, score: 0.81, lists: { "photo-photo": { rank: 1, similarity: 0.8 } }, matchedCode: null, matchedCodeModels: null,
  conditionMatch: { volumeMl: "fits", materials: null, sizeCm: null, printTechniques: null, sheets: null, gsm: null },
  confidence: { percent: 74, level: "medium" }, modelId: 42, source: { code: "axpol", name: "Axpol", kind: "supplier" }, code: "V1234",
  name: "Mug", category: ["Kitchen", "Mugs"], pageUrl: null, collectedAt: null, priceTerms: null,
  photos: [{ id: 7, url: "https://cdn.example.test/a.jpg", urlLarge: null, thumbUrl: "/api/photos/stored/ab.webp", similarity: 0.8, skus: [] }],
  colorPhotos: { red: { id: 9, url: "https://cdn.example.test/r.jpg", urlLarge: null, thumbUrl: null, similarity: null, skus: ["V1234-02"] } },
  variants: [{
    sku: "V1234-01", color: "white", colorGroups: ["white"], size: null, inStock: 120,
    nextArrival: { date: "2026-12-01", quantity: 500 }, price: { amount: "2.10", currency: "EUR", minQuantity: 1 },
    priceSteps: [{ minQuantity: 500, amount: "1.90" }], offer: null,
  }],
});

const response = () => ({
  searchId: "3f1c", model: "gemini", lists: ["photo-photo"], isComplete: true, hasCloseMatch: null,
  queryParse: {
    status: "ok", model: "claude-haiku-5-5", englishText: "white mug", products: ["white mug"],
    conditions: [{ volumeMl: { min: 300, max: null }, materials: ["ceramic"], sizeCm: null, printTechniques: [] }],
    suggestedFilters: { sharedCategories: ["mugs"], colors: ["white"], materials: [], price: { min: null, max: 2, currency: "EUR" } },
    dropped: [],
  },
  tookMs: 840, results: [result()], settings: {}, changedSettings: [],
  featureChecks: [
    { status: "ok", model: "claude-haiku-5-5", checked: 48, fits: 12, against: 3 },
    { status: "unavailable", model: "claude-haiku-5-5", reason: "timed-out", message: "x" },
  ],
});

describe("isSearchResponse", () => {
  it("takes the answer the server sends", () => {
    expect(isSearchResponse(response())).toBe(true);
    expect(isSearchResponse({ ...response(), queryParse: null, results: [] })).toBe(true);
    expect(isSearchResponse({ ...response(), queryParse: { status: "unavailable", model: "m", reason: "timed-out", message: "x" } }))
      .toBe(true);
  });

  it("takes the exact conditions with their counts, with a count not made in time, and an answer without any", () => {
    const exact = { conditions: [{ key: "volumeMl", models: 12, isHeld: true }, { key: "gsm", models: null, isHeld: false }], together: null, hidden: null };
    expect(isSearchResponse({ ...response(), exact })).toBe(true);
    expect(isSearchResponse({ ...response(), exact: null })).toBe(true);
    expect(isSearchResponse({ ...response(), results: [{ ...result(), nearConditions: ["volumeMl"] }] })).toBe(true);
  });

  it("takes an answer without the settings, as a search of before them", () => {
    const older: Partial<ReturnType<typeof response>> = response();
    delete older.settings;
    delete older.changedSettings;
    delete older.featureChecks;
    expect(isSearchResponse(older)).toBe(true);
  });

  it.each([
    ["no object", null],
    ["a proxy's page", "<html>"],
    ["no results", { ...response(), results: undefined }],
    ["results not a list", { ...response(), results: {} }],
    ["no search id", { ...response(), searchId: 7 }],
    ["a reading of another shape", { ...response(), queryParse: { status: "ok", englishText: "mug" } }],
    ["a bad result", { ...response(), results: [{ ...result(), variants: null }] }],
    ["a condition without its materials", { ...response(), queryParse: { ...response().queryParse, conditions: [{ volumeMl: null, sizeCm: null }] } }],
    ["a size of another shape", {
      ...response(), queryParse: { ...response().queryParse, conditions: [{ volumeMl: null, materials: [], sizeCm: {} }] },
    }],
    ["an exact condition without its key", { ...response(), exact: { conditions: [{ models: 1, isHeld: true }], together: 1, hidden: 0 } }],
    ["an exact condition without its count", { ...response(), exact: { conditions: [{ key: "gsm", isHeld: true }], together: 1, hidden: 0 } }],
    ["a feature check without its counts", { ...response(), featureChecks: [{ status: "ok", model: "m" }] }],
  ])("refuses %s", (_name, value) => {
    expect(isSearchResponse(value)).toBe(false);
  });

  it("names the first field it cannot read, for the console", () => {
    expect(searchAnswerProblem(response())).toBeNull();
    expect(searchAnswerProblem("<html>")).toBe("");
    expect(searchAnswerProblem({ ...response(), tookMs: null })).toBe("tookMs");
    expect(searchAnswerProblem({ ...response(), results: [result(), { ...result(), photos: [{}] }] })).toBe("results.1.photos");
    expect(searchAnswerProblem({ ...response(), results: [null] })).toBe("results.0");
  });
});

describe("isSearchResult", () => {
  it.each([
    ["a model id not whole", { ...result(), modelId: 4.2 }],
    ["no source name", { ...result(), source: { code: "axpol" } }],
    ["a source of no known kind", { ...result(), source: { code: "axpol", name: "Axpol", kind: "partner" } }],
    ["price terms of no known kind", { ...result(), priceTerms: "retail" }],
    ["a collection date that is none", { ...result(), collectedAt: "yesterday" }],
    ["a photo without its address", { ...result(), photos: [{ id: 1, urlLarge: null, thumbUrl: null }] }],
    ["a price of another shape", { ...result(), variants: [{ ...result().variants[0], price: { amount: 2.1 } }] }],
    ["a price ordered online of another shape",
      { ...result(), variants: [{ ...result().variants[0], price: { amount: "2.10", currency: "EUR", minQuantity: 1, online: { percent: "3", amount: "2.037" } } }] }],
    ["no price steps", { ...result(), variants: [{ ...result().variants[0], priceSteps: undefined }] }],
    ["a price step of another shape", { ...result(), variants: [{ ...result().variants[0], priceSteps: [{ minQuantity: "500", amount: "1.90" }] }] }],
    ["an unknown confidence", { ...result(), confidence: { percent: 74, level: "sure" } }],
    ["a category not a list of names", { ...result(), category: "Mugs" }],
    ["a page link that is no web address", { ...result(), pageUrl: "javascript:alert(1)" }],
    ["colour photos as a list", { ...result(), colorPhotos: [] }],
    ["a colour photo without its address", { ...result(), colorPhotos: { red: { id: 9, urlLarge: null, thumbUrl: null } } }],
  ])("refuses %s", (_name, value) => {
    expect(isSearchResult(value)).toBe(false);
  });

  it("takes a result without colour photos, as a server of before them sends it", () => {
    const older: Partial<ReturnType<typeof result>> = result();
    delete older.colorPhotos;
    expect(isSearchResult(older)).toBe(true);
    expect(isSearchResult({ ...result(), colorPhotos: {} })).toBe(true);
  });
});
