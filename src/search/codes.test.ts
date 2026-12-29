import { describe, expect, it } from "vitest";
import { codeHits, codeTokens, preferredMatches, textWithoutCodes, withCodeHits } from "./codes.js";
import type { FusedModel } from "./rank.js";

const match = (modelId: number, isModelCode = false) => ({ modelId, label: `axpol ${modelId}`, isModelCode });

describe("codeTokens", () => {
  it("finds codes among words, signs and any case", () => {
    expect(codeTokens("Angebot für 250 x Artikelnummer:IT3787-09, in rot")).toEqual(["IT3787-09"]);
    expect(codeTokens("(V5805/A) p437.140. V2233-03")).toEqual(["V5805/A", "p437.140", "V2233-03"]);
  });

  it("leaves out plain words and numbers, and names a code once", () => {
    expect(codeTokens("термочашка 350 ml 10 штук, 12.5 cm")).toEqual([]);
    expect(codeTokens("V2233 V2233")).toEqual(["V2233"]);
  });

  it("takes a number of 6 digits and more for a code anywhere", () => {
    expect(codeTokens("Angebot 250 Stück 1261803 in rot")).toEqual(["1261803"]);
    expect(codeTokens("ручки 002402 і 56-1101117, сумка 01029-02")).toEqual(["002402", "56-1101117", "01029-02"]);
  });

  it("takes an article of three digits, a dot and 4 to 6 more, and no amount", () => {
    expect(codeTokens("пляшка 500.124143, 100 шт")).toEqual(["500.124143"]);
    expect(codeTokens("105.20841 і 130.2113")).toEqual(["105.20841", "130.2113"]);
    expect(codeTokens("120.000 штук, 100.50 EUR, 1.234.567 шт")).toEqual([]);
  });

  it("takes a number of 4 or 5 digits when the text is codes alone", () => {
    expect(codeTokens("12618")).toEqual(["12618"]);
    expect(codeTokens("0641, 5246; IT3787-09")).toEqual(["0641", "5246", "IT3787-09"]);
  });

  it("takes a number of 4 or 5 digits after a code word", () => {
    expect(codeTokens("Art.-Nr.: 5246, 1500 Stück")).toEqual(["5246"]);
    expect(codeTokens("ручка за артикулом 12618, синя, 2500 шт")).toEqual(["12618"]);
    expect(codeTokens("Kugelschreiber #0641 und Ref. 15246")).toEqual(["0641", "15246"]);
    expect(codeTokens("смарт-годинник код: 20607")).toEqual(["20607"]);
  });

  it("leaves out amounts, measures and standards among words", () => {
    expect(codeTokens("термокружка 1200 ml, 1500 шт")).toEqual([]);
    expect(codeTokens("powerbank 8000 mAh, 10.000 mAh, ISO 22196")).toEqual([]);
    expect(codeTokens("ручка 12618 синя, Smart 5246")).toEqual([]);
  });
});

describe("codeHits", () => {
  it("goes by the order of the text and names a model once", () => {
    const matches = new Map([["v1-01", [match(7)]], ["v2", [match(9, true)]], ["v1", [match(7, true)]]]);
    expect(codeHits(["V2", "V1-01", "V1"], matches)).toEqual([{ modelId: 9, code: "V2" }, { modelId: 7, code: "V1-01" }]);
  });

  it("takes a model's own code before a SKU equal to it, and every model of a code two suppliers share", () => {
    expect(preferredMatches([match(1), match(2, true)]).map((each) => each.modelId)).toEqual([2]);
    const shared = new Map([["x1", [match(1, true), match(2, true)]]]);
    expect(codeHits(["X1"], shared).map((hit) => hit.modelId).toSorted()).toEqual([1, 2]);
  });

  it("puts each supplier's model before the competitors' that sell it", () => {
    const paired = (modelId: number, pairedModelId: number) => ({ ...match(modelId, true), pairedModelId });
    const hits = codeHits(["X1"], new Map([["x1", [paired(30, 1), match(2, true), paired(31, 2), match(1, true)]]]));
    const products = hits.map((hit) => hit.pairedModelId ?? hit.modelId);
    expect(products.indexOf(1)).toBeLessThan(hits.findIndex((hit) => hit.modelId === 30));
    expect(products.indexOf(2)).toBeLessThan(hits.findIndex((hit) => hit.modelId === 31));
    expect(hits.find((hit) => hit.modelId === 30)).toEqual({ modelId: 30, code: "X1", pairedModelId: 1 });
  });

  it("names both products when a competitor's own number is a supplier's SKU", () => {
    const shared = new Map([["6346606", [match(5), { ...match(40, true), isCompetitorCode: true as const }]]]);
    const hits = codeHits(["6346606"], shared);
    expect(hits.toSorted((a, b) => a.modelId - b.modelId)).toEqual([{ modelId: 5, code: "6346606" }, { modelId: 40, code: "6346606" }]);
    expect(withCodeHits([], hits, 24).map((model) => model.matchedCodeModels)).toEqual([2, 2]);
  });

  it("counts one product when a competitor's own number is the supplier's code its page gives, whatever the ids", () => {
    for (const [supplier, competitor] of [[1, 2], [2, 1]] as const) {
      const matches = [
        match(supplier, true), { ...match(competitor, true), isCompetitorCode: true as const }, { ...match(competitor, true), pairedModelId: supplier },
      ];
      const hits = codeHits(["X1"], new Map([["x1", matches]]));
      expect(hits).toHaveLength(2);
      expect(withCodeHits([], hits, 24).map((model) => model.matchedCodeModels)).toEqual([1, 1]);
    }
  });

  it("takes a competitor's page number before an article equal to it, as a supplier's", () => {
    const own = (modelId: number, isModelCode: boolean) => ({ ...match(modelId, isModelCode), isCompetitorCode: true as const });
    expect(codeHits(["1"], new Map([["1", [own(40, false), own(41, true)]]])).map((hit) => hit.modelId)).toEqual([41]);
  });
});

describe("textWithoutCodes", () => {
  it("takes the found codes out and leaves the rest", () => {
    expect(textWithoutCodes("250 x IT3787-09 in rot, IT3787", ["IT3787-09", "IT3787"])).toBe("250 x in rot,");
  });

  it("keeps a code the catalogues do not have", () => {
    expect(textWithoutCodes("V2233 oder ZZ9", ["V2233"])).toBe("oder ZZ9");
  });

  it("leaves nothing when no word is left to read", () => {
    expect(textWithoutCodes("IT3787-09", ["IT3787-09"])).toBeUndefined();
    expect(textWithoutCodes("250 x IT3787-09!", ["IT3787-09"])).toBeUndefined();
  });
});

describe("withCodeHits", () => {
  const fused: FusedModel[] = [
    { modelId: 1, score: 0.03, lists: {}, photos: [] },
    { modelId: 2, score: 0.02, lists: { "text-text": { rank: 2, similarity: 0.8 } }, photos: [] },
  ];

  it("puts the named models first, keeping what the lists found of them", () => {
    const merged = withCodeHits(fused, [{ modelId: 9, code: "X9" }, { modelId: 2, code: "X2" }], 24);
    expect(merged.map((model) => [model.modelId, model.matchedCode])).toEqual([[9, "X9"], [2, "X2"], [1, undefined]]);
    expect(merged[0]).toEqual({ modelId: 9, score: 0, lists: {}, photos: [], matchedCode: "X9", matchedCodeModels: 1 });
    expect(merged[1]?.lists).toEqual(fused[1]?.lists);
  });

  it("counts the models a code shared by suppliers named, the limit aside", () => {
    const hits = [{ modelId: 9, code: "5246" }, { modelId: 2, code: "5246" }, { modelId: 4, code: "12618" }];
    expect(withCodeHits(fused, hits, 2).map((model) => [model.modelId, model.matchedCodeModels])).toEqual([[9, 2], [2, 2]]);
    expect(withCodeHits(fused, hits, 24).at(2)?.matchedCodeModels).toBe(1);
  });

  it("counts a competitor's model as the supplier's product it sells", () => {
    const hits = [{ modelId: 9, code: "AP1" }, { modelId: 30, code: "AP1", pairedModelId: 9 }, { modelId: 31, code: "AP1", pairedModelId: 9 }];
    expect(withCodeHits(fused, hits, 24).slice(0, 3).map((model) => model.matchedCodeModels)).toEqual([1, 1, 1]);
    expect(withCodeHits(fused, hits.slice(1), 24)[0]?.matchedCodeModels).toBe(1);
  });

  it("stays within the limit and leaves the ranking alone without a code", () => {
    expect(withCodeHits(fused, [{ modelId: 9, code: "X9" }], 2).map((model) => model.modelId)).toEqual([9, 1]);
    expect(withCodeHits(fused, [], 24)).toEqual(fused);
  });
});
