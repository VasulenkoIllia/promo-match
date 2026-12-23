import { describe, expect, it } from "vitest";
import { cell, gridAnswer } from "./price-fixture.js";
import { priceGrid, priceTable } from "./price-grid.js";
import { ScraperError } from "./scraper-api.js";

const table = (overrides: Record<string, unknown> = {}) => priceTable(priceGrid(gridAnswer(overrides)));

describe("priceTable", () => {
  it("puts the kinds of printing down in the site's order and the quantities across, ascending", () => {
    const { quantities, rows } = table();
    expect(quantities).toEqual([25, 250]);
    expect(rows.map((row) => row.labels)).toEqual([["Unbedruckt"], ["1 Farbe", "Vorne (40x40mm)"], ["1 Farbe", "Vorne (40x40mm)"]]);
    expect(rows[0]?.cells).toEqual([{ unitPrice: "2.60", total: "65.00" }, { unitPrice: "2.40", total: "600.00" }]);
  });

  it("keeps two variants of one label apart and numbers the second", () => {
    const { rows } = table();
    expect(rows.map((row) => row.repeat)).toEqual([1, 1, 2]);
    expect(rows[1]?.cells).toEqual([{ reason: "not_at_quantity" }, { unitPrice: "3.10", total: "775.00" }]);
    // The grid says nothing of the second one at 25
    expect(rows[2]?.cells).toEqual([null, { unitPrice: "3.30", total: "825.00" }]);
  });

  it("shows an axis and a reason it does not know, and a variant the axes do not list by its key", () => {
    const { rows } = table({
      axes: [...gridAnswer().axes as unknown[], { key: "finish", type: "new_type", label: "Finish", variants: [{ key: "m", label: "Matt" }] }],
      cells: [cell({ print_option: "3 Farben", finish: "m" }, 25, null, "sold_out")],
    });
    expect(rows).toEqual([{ labels: ["3 Farben", "Matt"], repeat: 1, cells: [{ reason: "sold_out" }, null] }]);
  });
});

describe("priceGrid", () => {
  it("reads the scope of a narrow collection", () => {
    expect(priceGrid(gridAnswer({ scope: { quantities: [300], site_quantities: false, axes: { print_option: ["1 Farbe"] } } })).scope)
      .toEqual({ quantities: [300], isSiteQuantities: false, variants: ["1 Farbe"] });
  });

  it("gives a cell with neither a price nor a reason no price", () => {
    expect(priceGrid(gridAnswer({ cells: [{ variant: {}, quantity: 25, price: null }] })).cells[0]).toMatchObject({ price: null, reason: "unknown" });
  });

  it("stops on a grid of another shape rather than show a part of it", () => {
    const broken: Record<string, unknown>[] = [
      { currency: null }, { currency: "euro" }, { vat_included: "no" }, { scope: null }, { cells: {} }, { quantities: [{ quantity: "25" }] },
      { axes: [{ key: "print_option" }] }, { cells: [{ variant: { print_option: 1 }, quantity: 25 }] },
      { cells: [{ variant: {}, quantity: 25, price: { unit_price: 2.6, total: "65.00" } }] },
      { cells: [{ variant: {}, quantity: 25, price: { unit_price: "2,60", total: "65.00" } }] },
    ];
    for (const overrides of broken) expect(() => priceGrid(gridAnswer(overrides)), JSON.stringify(overrides)).toThrow(ScraperError);
    expect(() => priceGrid(null)).toThrow(ScraperError);
  });
});
