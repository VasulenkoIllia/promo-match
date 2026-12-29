import { describe, expect, it } from "vitest";
import type { ComparisonOffer, ComparisonRow } from "./comparisons-api";
import {
  chosenCompetitors, comparisonIdOf, comparisonParamsOf, comparisonViewOf, competitorColumns, toggledCompetitor, typedQuantities,
} from "./comparison-query";

const SOURCES = ["a", "b", "c"].map((letter) => ({ code: `competitor-${letter}`, name: letter.toUpperCase() }));

describe("comparisonViewOf", () => {
  const view = (query: string, quantities = [100, 250, 500]) => comparisonViewOf(new URLSearchParams(query), quantities);

  it("shows the quantity of the address while the comparison has it", () => {
    expect(view("quantity=500&model=7")).toEqual({ quantity: 500, modelId: 7 });
    expect(view(comparisonParamsOf({ quantity: 100, modelId: null }).toString())).toEqual({ quantity: 100, modelId: null });
  });

  it("starts from 250, else from the smallest", () => {
    for (const query of ["", "quantity=300", "quantity=abc", "quantity=0"]) expect(view(query).quantity).toBe(250);
    expect(view("", [50, 1000]).quantity).toBe(50);
  });

  it("opens no card for a number no product has", () => {
    for (const query of ["model=0", "model=-1", "model=x", "model=2147483648"]) expect(view(query).modelId).toBeNull();
  });
});

describe("comparisonIdOf", () => {
  it("reads a whole number of the path and nothing else", () => {
    expect(comparisonIdOf("12")).toBe(12);
    for (const text of [undefined, "", "0", "x", "1.5", "99999999999"]) expect(comparisonIdOf(text)).toBeNull();
  });
});

describe("typedQuantities", () => {
  it("reads the numbers ascending, each once", () => {
    expect(typedQuantities(" 500, 100;250, 100 ")).toEqual([100, 250, 500]);
  });

  it("says what is wrong", () => {
    expect(typedQuantities(" , ")).toBe("none");
    expect(typedQuantities("1 000")).toBe("notNumbers");
    expect(typedQuantities("0")).toBe("notNumbers");
    expect(typedQuantities("1,2,3,4,5,6")).toBe("tooMany");
  });
});

describe("the competitors chosen", () => {
  it("are every one while none is named, or none of those named is in the catalogue any more", () => {
    expect(chosenCompetitors({ competitors: [], sources: SOURCES })).toEqual(["competitor-a", "competitor-b", "competitor-c"]);
    expect(chosenCompetitors({ competitors: ["competitor-x"], sources: SOURCES })).toHaveLength(3);
  });

  it("lose one by a press and take it back; every one chosen is kept as an empty choice", () => {
    expect(toggledCompetitor({ competitors: [], sources: SOURCES }, "competitor-b")).toEqual(["competitor-a", "competitor-c"]);
    expect(toggledCompetitor({ competitors: ["competitor-c", "competitor-a"], sources: SOURCES }, "competitor-b")).toEqual([]);
  });

  it("keep the last one", () => {
    expect(toggledCompetitor({ competitors: ["competitor-a"], sources: SOURCES }, "competitor-a")).toBeNull();
  });
});

describe("competitorColumns", () => {
  const row = (...codes: string[]) => ({
    offers: codes.map((code) => ({ source: { code, name: code } }) as ComparisonOffer),
  }) as ComparisonRow;

  it("gives a column to a competitor chosen that sells a product, and names the rest of those chosen", () => {
    const rows = [row("competitor-a"), row("competitor-a", "competitor-b")];
    expect(competitorColumns({ competitors: [], sources: SOURCES, rows })).toEqual({ shown: SOURCES.slice(0, 2), without: SOURCES.slice(2) });
    expect(competitorColumns({ competitors: ["competitor-b"], sources: SOURCES, rows })).toEqual({ shown: [SOURCES[1]], without: [] });
  });
});
