import { describe, expect, it, vi } from "vitest";
import { bestMatches, measurementLines, measurePhotoMatch, type NearestPhoto } from "./photo-match.js";

// config.ts reads DATABASE_URL on import, through the search's store; the measurement needs none of it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "", config: {} }));

const near = (competitorModelId: number, modelId: number, distance: number): NearestPhoto => ({ competitorModelId, modelId, distance });

describe("bestMatches", () => {
  it("takes the supplier's model of the nearest photo of all a model's photos, a tie to the smaller id", () => {
    expect(bestMatches([near(1, 9, 0.2), near(1, 7, 0.05), near(2, 8, 0.1), near(2, 3, 0.1)])).toEqual([
      { competitorModelId: 1, modelId: 7, similarity: 0.95 },
      { competitorModelId: 2, modelId: 3, similarity: 0.9 },
    ]);
  });
});

describe("measurePhotoMatch", () => {
  it("counts by threshold the models the photo reaches and those it names the paired model of", () => {
    const pairs = new Map([[1, new Set([7])], [2, new Set([4])], [3, new Set([5, 6])]]);
    const measured = measurePhotoMatch([
      { competitorModelId: 1, modelId: 7, similarity: 0.99 },
      { competitorModelId: 2, modelId: 8, similarity: 0.96 },
      { competitorModelId: 3, modelId: 6, similarity: 0.81 },
    ], pairs);
    expect(measured).toMatchObject({ measured: 3, paired: 2 });
    expect(measured.byThreshold.find((each) => each.threshold === 0.95)).toEqual({ threshold: 0.95, reached: 2, paired: 1 });
    expect(measured.byThreshold.find((each) => each.threshold === 0.8)).toEqual({ threshold: 0.8, reached: 3, paired: 2 });
    expect(measurementLines("competitor-a", measured)[0]).toContain("for 2 (66.7%)");
  });
});
