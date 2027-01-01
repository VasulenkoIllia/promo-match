import { describe, expect, it } from "vitest";
import { colorVariants, groupVariants } from "./color-photos.js";
import type { ColorGroup } from "./query-parse-contract.js";
import {
  assembleResults, cardFirstVariants, cardGroupVariants, colorFirstPhotos, firstShownVariants, type ResultPhoto, shownPhotos,
  variantOf, withColorFirst,
} from "./results.js";
import type { ModelRow, PhotoRow, VariantRow } from "./store.js";

const model = (id: number, coverPhotoUrl: string | null = null, coverThumbSha256: string | null = null): ModelRow => ({
  id, sourceCode: "axpol", sourceName: "Axpol", sourceKind: "supplier", ownPageUrl: null, seenAt: null, ownPriceTerms: null, savedDiscount: null, code: `M${id}`,
  externalId: null, name: `Mug ${id}`, category: ["DRINKWARE", "mugs"], textLanguage: "en", categoryLanguage: "en",
  coverPhotoUrl, coverThumbSha256,
});
const SHA = "ab".repeat(32);

const against = { volumeMl: "against", materials: null, sizeCm: null, printTechniques: null, sheets: null, gsm: null, priceEur: null } as const;

const query = { model: "gemini-embedding-2/1536", isRead: true, isByText: true, isLong: false, hasCloseMatch: true } as const;

const variant: VariantRow = {
  id: 105, modelId: 1, sku: "M1-05", externalId: null, color: "red", groupColor: "red", size: null, inStock: 120, nextArrivalDate: "2026-11-10",
  nextArrivalQuantity: 500, price: "2.5000", currency: "PLN", priceMinQuantity: 50,
  priceSteps: [{ minQuantity: 100, amount: "2.2000" }, { minQuantity: 250, amount: "2.0000" }], offer: "promotion",
  regularPrice: "3.1000",
};

describe("assembleResults", () => {
  it("joins the fused models with their details, in the fused order", () => {
    const results = assembleResults(
      [
        { modelId: 2, score: 0.03, lists: { "text-text": { rank: 1, similarity: 0.8 } }, photos: [] },
        { modelId: 1, score: 0.02, lists: { "image-photo": { rank: 1, similarity: 0.9 } }, photos: [{ photoId: 10, imageSha256: "sha10", similarity: 0.9 }] },
      ],
      [model(1, "https://cdn.test/m1.jpg"), model(2, "https://cdn.test/m2.jpg", SHA)],
      [variant, {
        ...variant, sku: "M1-02", inStock: null, nextArrivalDate: null, nextArrivalQuantity: null, price: null, currency: null,
        priceMinQuantity: null, priceSteps: [], offer: null, regularPrice: "3.1000",
      }],
      [{ id: 10, url: "https://cdn.test/p10.jpg", urlLarge: null, thumbSha256: null, skus: ["M1-05"] }],
      new Map([[1, { match: against, near: ["gsm"] }]]),
      query,
    );
    expect(results.map((result) => [result.rank, result.modelId])).toEqual([[1, 2], [2, 1]]);
    expect(results.map((result) => result.conditionMatch)).toEqual([null, against]);
    expect(results.map((result) => result.nearConditions)).toEqual([[], ["gsm"]]);
    expect(results.map((result) => result.confidence)).toEqual([{ percent: 90, level: "high" }, { percent: 25, level: "low" }]);
    // Found by its text only: the cover stands in for a matched photo
    expect(results[0]?.photos).toEqual([{
      id: null, url: "https://cdn.test/m2.jpg", urlLarge: null, thumbUrl: `/api/photos/stored/${SHA}.webp`, similarity: null, skus: [],
    }]);
    expect(results[0]?.variants).toEqual([]);
    // No reduced copy yet: the screen shows the supplier's link
    expect(results[1]?.photos).toEqual([{
      id: 10, url: "https://cdn.test/p10.jpg", urlLarge: null, thumbUrl: null, similarity: 0.9, skus: ["M1-05"],
    }]);
    expect(results[1]?.variants).toEqual([
      { sku: "M1-05", color: "red", colorGroups: ["red"], size: null, inStock: 120, nextArrival: { date: "2026-11-10", quantity: 500 },
        price: { amount: "2.5000", currency: "PLN", minQuantity: 50 },
        priceSteps: [{ minQuantity: 100, amount: "2.2000" }, { minQuantity: 250, amount: "2.0000" }], offer: "promotion",
        regularPrice: "3.1000" },
      // Without a price, no regular one to set beside it
      { sku: "M1-02", color: "red", colorGroups: ["red"], size: null, inStock: null, nextArrival: null, price: null, priceSteps: [],
        offer: null, regularPrice: null },
    ]);
    expect(results[1]?.category).toEqual(["DRINKWARE", "mugs"]);
  });

  it("leaves out a model that is gone by the time of the details, and ranks the rest on", () => {
    const results = assembleResults(
      [{ modelId: 3, score: 0.03, lists: {}, photos: [] }, { modelId: 1, score: 0.02, lists: {}, photos: [] }],
      [model(1)], [], [], new Map(), query,
    );
    expect(results.map((result) => [result.rank, result.modelId, result.photos])).toEqual([[1, 1, []]]);
  });

  it("gives a competitor's product its own page, terms and date, and its photos only as copies", () => {
    const competitor: ModelRow = {
      ...model(5, "https://shop.example/5.jpg", SHA), sourceCode: "competitor-b", sourceName: "B", sourceKind: "competitor",
      ownPageUrl: "https://shop.example/p/5", seenAt: "2026-11-16T10:00:00Z", ownPriceTerms: "unprinted-net",
    };
    const [found] = assembleResults([{ modelId: 5, score: 0.02, lists: {}, photos: [] }], [competitor], [], [], new Map(), query);
    expect(found).toMatchObject({
      source: { code: "competitor-b", kind: "competitor" }, pageUrl: "https://shop.example/p/5",
      collectedAt: "2026-11-16T10:00:00Z", priceTerms: "unprinted-net",
    });
    expect(found?.photos.map((photo) => [photo.url, photo.urlLarge])).toEqual([[`/api/photos/stored/${SHA}.webp`, null]]);
    expect(found?.confidence).toBeNull();
    // The online price beside every step, for the screen's run size
    const priced = (savedDiscount: number | null) => assembleResults([{ modelId: 5, score: 0.02, lists: {}, photos: [] }],
      [{ ...competitor, savedDiscount }], [{ ...variant, modelId: 5 }], [], new Map(), query)[0]?.variants[0];
    expect(priced(null)?.price).toEqual({ amount: "2.5000", currency: "PLN", minQuantity: 50, online: { percent: 3, amount: "2.43" } });
    expect(priced(null)?.priceSteps).toEqual([
      { minQuantity: 100, amount: "2.2000", online: { percent: 3, amount: "2.13" } },
      { minQuantity: 250, amount: "2.0000", online: { percent: 3, amount: "1.94" } },
    ]);
    // The admin turned it off
    expect(priced(0)?.price).toEqual({ amount: "2.5000", currency: "PLN", minQuantity: 50 });
    expect(shownPhotos("competitor", [{ id: 1, url: "https://shop.example/1.jpg", urlLarge: null, thumbUrl: null, similarity: 0.9, skus: [] }]))
      .toEqual([]);
  });

  describe("the model's page on the supplier's site", () => {
    const runOut = { ...variant, sku: "M1-02", inStock: 0 };
    const pageOf = (rows: VariantRow[], matchedCode?: string) => assembleResults(
      [{ modelId: 1, score: 0.02, lists: {}, photos: [], ...(matchedCode ? { matchedCode } : {}) }],
      [model(1)], rows, [], new Map(), query,
    )[0]?.pageUrl;

    it("is the page of a variant in stock, past one that ran out", () => {
      expect(pageOf([runOut, variant])).toBe("https://axpol.com/de/search/m1-05.html");
    });

    it("is the page of the variant a code named, in stock or not", () => {
      expect(pageOf([runOut, variant], "m1-02")).toBe("https://axpol.com/de/search/m1-02.html");
    });

    it("is the first variant's when none is in stock, and none without variants", () => {
      expect(pageOf([runOut])).toBe("https://axpol.com/de/search/m1-02.html");
      expect(pageOf([])).toBeNull();
    });

    it("is a Makito search by the model's ERP number, which stays out of the result", () => {
      const makito: ModelRow = { ...model(1), sourceCode: "makito", sourceName: "Makito", code: "1011", externalId: "11011" };
      const [found] = assembleResults([{ modelId: 1, score: 0.02, lists: {}, photos: [] }], [makito], [variant], [], new Map(), query);
      expect(found?.pageUrl).toBe("https://www.makito.eu/de/catalogsearch/result/?q=11011");
      expect(found).not.toHaveProperty("externalId");
    });
  });
});

describe("withColorFirst", () => {
  const photo = (id: number | null, skus: string[]): ResultPhoto => ({
    id, url: `https://cdn.test/${String(id)}.jpg`, urlLarge: null, thumbUrl: null, similarity: id === null ? null : 0.9, skus,
  });
  const green = [{ modelId: 1, sku: "M1-09" }];

  it("keeps the photos when the first shows the colour, or the model has none of it", () => {
    const photos = [photo(1, ["M1-09"]), photo(2, ["M1-05"])];
    expect(withColorFirst(photos, green, photo(3, ["M1-09"]))).toBe(photos);
    expect(withColorFirst(photos, [], photo(3, ["M1-09"]))).toBe(photos);
  });

  it("puts a matched photo of the colour first, else the colour's own photo, three at most", () => {
    const matched = [photo(1, ["M1-05"]), photo(2, ["M1-09"])];
    expect(withColorFirst(matched, green, photo(3, ["M1-09"])).map(({ id }) => id)).toEqual([2, 1]);
    const red = [photo(1, ["M1-05"]), photo(2, ["M1-05"]), photo(4, ["M1-05"])];
    expect(withColorFirst(red, green, photo(3, ["M1-09"])).map(({ id }) => id)).toEqual([3, 1, 2]);
    expect(withColorFirst([photo(null, [])], green, photo(3, ["M1-09"])).map(({ id }) => id)).toEqual([3, null]);
    expect(withColorFirst(red, green, undefined)).toBe(red);
  });
});

describe("the variant a code named, first on the card", () => {
  const white = { ...variant, id: 701, modelId: 7, sku: "16225-01", color: "white", groupColor: "white" };
  const black = { ...variant, id: 702, modelId: 7, sku: "16225-02", color: "black", groupColor: "black" };
  const photoOf = (id: number, sku: string) =>
    ({ id, url: `https://cdn.test/${sku}.jpg`, urlLarge: null, thumbSha256: null, skus: [sku] });

  it("is the variant whose SKU the code is, whatever the case, before the colour the query names", () => {
    expect(firstShownVariants([white, black], "16225-02", ["white"])).toEqual([{ id: 702, modelId: 7, sku: "16225-02" }]);
    expect(firstShownVariants([white, { ...black, sku: "IT3787-09" }], "it3787-09", [])).toEqual([{ id: 702, modelId: 7, sku: "IT3787-09" }]);
  });

  it("leaves a model's code to the colour the query names", () => {
    expect(firstShownVariants([white, black], "16225", ["black"])).toEqual([{ id: 702, modelId: 7, sku: "16225-02" }]);
    expect(firstShownVariants([white, black], "16225", [])).toEqual([]);
    expect(cardFirstVariants([
      { modelId: 7, score: 0, lists: {}, photos: [], matchedCode: "16225-02" },
      { modelId: 1, score: 0, lists: {}, photos: [] },
    ], [white, black, { ...variant, id: 109, sku: "M1-09", color: "black", groupColor: "black" }], ["black"]))
      .toEqual([{ id: 702, modelId: 7, sku: "16225-02" }, { id: 109, modelId: 1, sku: "M1-09" }]);
  });

  it("shows a model the code alone found by that variant's photo, the cover after it but never twice", () => {
    const cardOf = (cover: string) => assembleResults(
      [{ modelId: 7, score: 0, lists: {}, photos: [], matchedCode: "16225-02", matchedCodeModels: 1 }],
      [model(7, cover)], [white, black], [], new Map(), query,
      { colors: [], photos: { first: new Map([[7, photoOf(13, "16225-02")]]), byGroup: new Map() } },
    )[0]?.photos.map((photo) => photo.url);
    expect(cardOf("https://cdn.test/16225-01.jpg")).toEqual(["https://cdn.test/16225-02.jpg", "https://cdn.test/16225-01.jpg"]);
    expect(cardOf("https://cdn.test/16225-02.jpg")).toEqual(["https://cdn.test/16225-02.jpg"]);
  });
});

describe("colorVariants", () => {
  it("takes the variants of a colour asked by the search's own rule of colour names", () => {
    const rows = [variant, { ...variant, id: 109, sku: "M1-09", color: "Dark green", groupColor: "Dark green" }, { ...variant, id: 110, sku: "M1-10", color: null, groupColor: null }];
    expect(colorVariants(rows, ["green"])).toEqual([{ id: 109, modelId: 1, sku: "M1-09" }]);
    expect(colorVariants(rows, [])).toEqual([]);
  });
});

describe("a colour shown in German (owner's decision 2026-12-08)", () => {
  it("keeps to the English name for the colour groups, which the search's rule reads", () => {
    const rot = { ...variant, color: "rot", groupColor: "red" };
    expect(variantOf(rot, null)).toMatchObject({ color: "rot", colorGroups: ["red"] });
    expect(colorVariants([rot], ["red"])).toEqual([{ id: 105, modelId: 1, sku: "M1-05" }]);
    expect(groupVariants([rot])).toEqual([{ id: 105, modelId: 1, sku: "M1-05", group: "red" }]);
  });
});

describe("the photo of each colour of a model, for the screen's order «спершу <колір>»", () => {
  const red = { ...variant, sku: "M1-05", color: "red", groupColor: "red" };
  const green = { ...variant, id: 109, sku: "M1-09", color: "Dark green", groupColor: "Dark green" };
  const twoTone = { ...variant, id: 111, sku: "M1-11", color: "black/white", groupColor: "black/white" };
  const photo = (id: number | null, skus: string[], url = `https://cdn.test/${String(id)}.jpg`): ResultPhoto => ({
    id, url, urlLarge: null, thumbUrl: null, similarity: id === null ? null : 0.9, skus,
  });
  const row = (id: number, skus: string[], thumbSha256: string | null = null): PhotoRow => ({
    id, url: `https://cdn.test/${String(id)}.jpg`, urlLarge: null, thumbSha256, skus,
  });
  const groups = (entries: [ColorGroup, PhotoRow][]) => new Map<ColorGroup, PhotoRow>(entries);
  // As colorPhotos holds it: what the screen reads of a photo
  const shown = (id: number, url = `https://cdn.test/${String(id)}.jpg`) => ({ id, url, urlLarge: null, thumbUrl: url.startsWith("/") ? url : null });

  it("takes each variant by every colour group of its name", () => {
    expect(groupVariants([red, twoTone, { ...variant, sku: "M1-12", color: null, groupColor: null }, { ...variant, sku: "M1-13", color: "S/C", groupColor: "S/C" }]))
      .toEqual([
        { id: 105, modelId: 1, sku: "M1-05", group: "red" }, { id: 111, modelId: 1, sku: "M1-11", group: "black" },
        { id: 111, modelId: 1, sku: "M1-11", group: "white" },
      ]);
  });

  it("reads none of a model a code named a variant of, whose card keeps that variant first", () => {
    expect(cardGroupVariants([
      { modelId: 7, score: 0, lists: {}, photos: [], matchedCode: "16225-02" },
      { modelId: 1, score: 0, lists: {}, photos: [], matchedCode: "M1" },
    ], [{ ...red, modelId: 7, sku: "16225-02" }, red, green])).toEqual([
      { id: 105, modelId: 1, sku: "M1-05", group: "red" }, { id: 109, modelId: 1, sku: "M1-09", group: "green" },
    ]);
  });

  it("gives a colour the photo its card would put first, a matched one of it before its own", () => {
    const matched = [photo(1, ["M1-05"]), photo(2, ["M1-09"])];
    expect(colorFirstPhotos("supplier", matched, [red, green, twoTone], groups([
      ["red", row(1, ["M1-05"])], ["green", row(3, ["M1-09"])], ["black", row(4, ["M1-11"])],
    ]))).toEqual({ green: shown(2), black: shown(4) });
  });

  it("leaves out a colour whose photo is the cover shown, a competitor's photo with no copy, and a model with none", () => {
    expect(colorFirstPhotos("supplier", [photo(null, [], "https://cdn.test/3.jpg")], [green], groups([["green", row(3, ["M1-09"])]])))
      .toEqual({});
    expect(colorFirstPhotos("competitor", [photo(1, ["M1-05"])], [red, green], groups([["green", row(3, ["M1-09"])]]))).toEqual({});
    const stored = `/api/photos/stored/${SHA}.webp`;
    expect(colorFirstPhotos("competitor", [photo(1, ["M1-05"])], [red, green], groups([["green", row(3, ["M1-09"], SHA)]])))
      .toEqual({ green: shown(3, stored) });
    expect(colorFirstPhotos("supplier", [photo(1, ["M1-05"])], [red], undefined)).toEqual({});
  });

  it("goes with each card: the colour the text names first on it, the other colours for the screen", () => {
    const [found] = assembleResults(
      [{ modelId: 1, score: 0.02, lists: {}, photos: [{ photoId: 1, imageSha256: "sha1", similarity: 0.9 }] }],
      [model(1)], [red, green], [row(1, ["M1-05"])], new Map(), query,
      {
        colors: ["green"],
        photos: {
          first: new Map([[1, row(3, ["M1-09"])]]),
          byGroup: new Map([[1, groups([["red", row(1, ["M1-05"])], ["green", row(3, ["M1-09"])]])]]),
        },
      },
    );
    expect(found?.photos.map(({ id }) => id)).toEqual([3, 1]);
    expect(found?.colorPhotos).toEqual({ red: shown(1) });
  });
});
