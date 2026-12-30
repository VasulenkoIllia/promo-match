import { describe, expect, it } from "vitest";
import type { CollectedPrice, ComparisonOffer, GridNote, OfferPrice, PlacePrice } from "./comparisons-api";
import { missingPlace, offerPlaces, placeRows } from "./place-rows";

const NOTE: GridNote = { currency: "EUR", isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt: "2026-12-30T19:51:20.000Z" };
type Place = [areaMm: number[] | null, amount: string];

const place = ([areaMm, amount]: Place): PlacePrice => ({
  areaMm, amount, total: String(Number(amount) * 50), isLowest: false, parts: [], isDeliveryIncluded: false, places: [], print: "Tampondruck", choices: [],
  others: [], unlisted: 0,
});
const collected = (...places: Place[]): CollectedPrice => {
  const [first] = places;
  return { kind: "collected", ...NOTE, ...place(first), prints: [], places: places.map(place) };
};
const offer = (modelId: number, code: string, price: OfferPrice): ComparisonOffer => ({
  modelId, source: { code, name: code }, code: `C${modelId}`, name: null, pageUrl: null, priceTerms: null, isDeliveryIncluded: false, collectedAt: null,
  prices: [{ kind: "not-collected" }, price], isAddedHere: false,
});
// The rows by their size, each with the offers that have a price in it
const rowsOf = (...offers: ComparisonOffer[]) => {
  const { shown, folded } = placeRows(offers, 1);
  const named = (rows: typeof shown) => rows.map((row) => [row.id, [...row.prices.keys()]]);
  return { shown: named(shown), folded: named(folded) };
};

describe("placeRows", () => {
  it("puts the prices of one size in one row, those most sites have first, and folds what one site alone has", () => {
    expect(rowsOf(
      offer(1, "competitor-a", collected([[35, 80], "6.70"], [[10, 50], "7.75"], [[90, 180], "7.03"])),
      offer(2, "competitor-c", collected([[10, 50], "6.11"], [[35, 80], "6.11"], [[15, 20], "6.11"])),
      offer(3, "competitor-d", { kind: "print-unnamed", prints: ["Tampondruck"], near: { ...NOTE, places: [place([[35, 80], "7.02"])] } }),
    )).toEqual({ shown: [["35x80", [1, 2, 3]], ["10x50", [1, 2]]], folded: [["15x20", [2]], ["90x180", [1]]] });
  });

  it("keeps in sight the cheapest place of a site that shares none with the others", () => {
    expect(rowsOf(
      offer(1, "competitor-a", collected([[35, 80], "6.70"], [[90, 180], "6.00"])), offer(2, "competitor-c", collected([[35, 80], "6.11"])),
      offer(3, "competitor-e", collected([[60, 60], "9.00"], [[40, 40], "8.00"])),
    )).toEqual({ shown: [["35x80", [1, 2]], ["40x40", [3]]], folded: [["90x180", [1]], ["60x60", [3]]] });
    // Alone, a site shows its cheapest place and folds the rest
    expect(rowsOf(offer(1, "competitor-a", collected([[35, 80], "6.70"], [[90, 180], "6.00"])))).toEqual({ shown: [["90x180", [1]]], folded: [["35x80", [1]]] });
  });

  it("does not fold the one price of the printing asked for behind a doubted one", () => {
    const [sure, untold] = [place([[30, 30], "4.00"]), { ...place([[40, 40], "3.00"]), doubt: "unnamed" as const }];
    const both = { ...collected([[30, 30], "4.00"]), places: [sure, untold] };
    expect(rowsOf(offer(1, "competitor-c", collected([[40, 40], "2.90"])), offer(2, "competitor-d", both)))
      .toEqual({ shown: [["40x40", [1, 2]], ["30x30", [2]]], folded: [] });
    expect(rowsOf(offer(2, "competitor-d", both))).toEqual({ shown: [["30x30", [2]]], folded: [["40x40", [2]]] });
  });

  it("takes sizes a millimetre apart for one place, but never two places of the same page", () => {
    expect(rowsOf(offer(1, "competitor-c", collected([[8, 51], "2.00"])), offer(2, "competitor-d", collected([[7.5, 50.8], "2.10"]))))
      .toEqual({ shown: [["8x51", [1, 2]]], folded: [] });
    expect(rowsOf(offer(1, "competitor-c", collected([[40, 40], "2.00"], [[40, 41], "2.10"])), offer(2, "competitor-a", collected([[40, 41], "2.20"]))))
      .toEqual({ shown: [["40x41", [1, 2]]], folded: [["40x40", [1]]] });
    expect(rowsOf(offer(1, "competitor-c", collected([[40, 40], "2.00"])), offer(2, "competitor-a", collected([[40, 42], "2.20"]))).shown).toHaveLength(2);
  });

  it("puts prices of exactly one size together before those a millimetre apart, whatever the order the sites list them in", () => {
    const both = collected([[40, 40], "2.00"], [[40, 41], "2.10"]);
    expect(rowsOf(offer(1, "competitor-a", collected([[40, 41], "2.20"])), offer(2, "competitor-c", both)))
      .toEqual({ shown: [["40x41", [1, 2]]], folded: [["40x40", [2]]] });
    expect(rowsOf(offer(1, "competitor-a", collected([[40, 41], "2.20"])), offer(2, "competitor-d", collected([[40, 40], "2.30"])), offer(3, "competitor-c", both)))
      .toEqual({ shown: [["40x40", [2, 3]], ["40x41", [1, 3]]], folded: [] });
  });

  it("does not call one place what the sites give no size for, nor two pages of one site two sites", () => {
    expect(rowsOf(
      offer(1, "competitor-f", collected([null, "2.00"], [null, "3.00"])), offer(2, "competitor-a", collected([[40, 40], "4.00"], [[50], "3.00"])),
      offer(3, "competitor-a", collected([[40, 40], "4.10"])),
    )).toEqual({ shown: [["50", [2]], ["40x40", [2, 3]], ["unsized", [1]]], folded: [] });
  });

  it("has no rows for prices without places", () => {
    expect(rowsOf(offer(1, "competitor-a", { kind: "not-collected" }), offer(2, "competitor-b", { kind: "print-unnamed", prints: [] }))).toEqual({ shown: [], folded: [] });
  });
});

describe("missingPlace", () => {
  const row = { id: "35x80", areaMm: [35, 80], prices: new Map() };
  const of = (...prices: OfferPrice[]) => prices.map((price, index) => offer(index + 1, "competitor-c", price));

  it("says there is no price only where every page of the competitor was read whole", () => {
    const whole = collected([[10, 50], "6.11"]);
    expect(missingPlace(row, of(whole), 1)).toBe("absent");
    expect(missingPlace(row, of(whole, { kind: "not-collected" }), 1)).toBe("absentHere");
    expect(missingPlace(row, of({ ...whole, isComplete: false }), 1)).toBe("absentHere");
    expect(missingPlace(row, of({ ...whole, isNarrow: true }), 1)).toBe("absentHere");
  });

  it("does not deny a price of a site that gives no sizes, nor in the row of those without one", () => {
    expect(missingPlace(row, of(collected([null, "2.00"])), 1)).toBe("sizesUntold");
    expect(missingPlace({ ...row, areaMm: null }, of(collected([[10, 50], "6.11"])), 1)).toBe("sizedOnly");
  });
});

describe("offerPlaces", () => {
  it("reads the prices of the printing asked for and those near it, and none where there are none", () => {
    const near = { ...NOTE, places: [place([[35, 80], "7.02"])] };
    expect(offerPlaces(collected([[35, 80], "6.70"]))?.places).toHaveLength(1);
    expect(offerPlaces({ kind: "print-unnamed", prints: ["Tampondruck"], near })).toEqual({ note: near, places: near.places });
    expect(offerPlaces({ kind: "print-absent", near })?.places).toBe(near.places);
    expect(offerPlaces({ kind: "print-absent" })).toBeNull();
  });
});
