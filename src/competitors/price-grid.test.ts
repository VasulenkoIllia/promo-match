import { describe, expect, it } from "vitest";
import { axis, cell, choicesAnswer, gridAnswer, partedCell } from "./price-fixture.js";
import { GridTooLarge, priceGrid, priceTable } from "./price-grid.js";
import { ScraperError } from "./scraper-api.js";

const table = (overrides: Record<string, unknown> = {}) => priceTable(priceGrid(gridAnswer(overrides)), null);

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
    expect(rows).toEqual([{ names: ["3 Farben", null, "Matt"], labels: ["3 Farben", "Matt"], repeat: 1, cells: [{ reason: "sold_out" }, null] }]);
  });

  it("names every axis of a site beside the row's choice on it", () => {
    const { axes, rows } = priceTable(priceGrid(choicesAnswer()), null);
    expect(axes).toEqual([{ type: "article", label: "Artikel" }, { type: "product_option", label: "Veredelung" }]);
    expect(rows.map((row) => row.names)).toEqual([["rot, M (+3)", "ohne"], ["rot, M (+3)", "matt"], ["blau", null]]);
    expect(rows[2]?.cells).toEqual([{ reason: "not_offered" }]);
  });

  describe("a reason the site gives for a choice as a whole", () => {
    const run = "1.00";
    const axes = [
      { key: "article", type: "article", label: "Artikel", variants: [{ key: "1", label: "blau" }, { key: "2", label: "blau" }] },
      { key: "check", type: "product_option", label: "Datencheck", variants: [{ key: "n", label: "ohne" }, { key: "y", label: "mit" }] },
    ];
    const rowsOf = (...cells: unknown[]) =>
      priceTable(priceGrid(gridAnswer({ quantities: [{ quantity: 50 }, { quantity: 100 }], axes, cells })), null).rows.map((row) => [row.names, row.cells]);
    const priced = { unitPrice: "1.00", total: "100.00" };

    it("stands in the rows of the choice, only where they say nothing, and not in those of another by the same name", () => {
      expect(rowsOf(
        cell({ article: "1" }, 50, null, "below_minimum"), cell({ article: "1" }, 100, null, "above_maximum"),
        cell({ article: "1", check: "n" }, 100, run), cell({ article: "1", check: "y" }, 50, null, "not_at_quantity"),
        cell({ article: "2", check: "n" }, 100, run),
      )).toEqual([
        [["blau", "ohne"], [{ reason: "below_minimum" }, priced]],
        [["blau", "mit"], [{ reason: "not_at_quantity" }, { reason: "above_maximum" }]],
        [["blau", "ohne"], [null, priced]],
      ]);
    });

    it("keeps its own row with no price beside it, and where every row of the choice has a price", () => {
      expect(rowsOf(cell({ article: "1" }, 50, null, "on_request"), cell({ article: "2", check: "n" }, 100, run))).toEqual([
        [["blau", null], [{ reason: "on_request" }, null]], [["blau", "ohne"], [null, priced]],
      ]);
      expect(rowsOf(cell({ article: "1" }, 100, null, "failed"), cell({ article: "1", check: "n" }, 100, run))).toEqual([
        [["blau", null], [null, { reason: "failed" }]], [["blau", "ohne"], [null, priced]],
      ]);
    });

    it("is not taken from a cell of no choice, which would stand for the whole product", () => {
      expect(rowsOf(cell({}, 50, null, "failed"), cell({ article: "1", check: "n" }, 100, run))).toEqual([
        [[null, null], [{ reason: "failed" }, null]], [["blau", "ohne"], [null, priced]],
      ]);
    });
  });

  it("puts the price of an order placed online beside the site's, out of the sum of the run", () => {
    // 104.50 less 3% is 101.365 for 100 pieces: 1.01 each, where the rounded 1.05 would give 1.02
    const price = { unit_price: "1.05", total: "104.50" };
    const { rows } = priceTable(priceGrid(gridAnswer({
      quantities: [{ quantity: 100 }], cells: [{ variant: {}, quantity: 100, price }, { variant: { print_option: "1 Farbe" }, quantity: 100, price: null }],
    })), 3);
    expect(rows.map((row) => row.cells[0])).toEqual([
      { unitPrice: "1.05", total: "104.50", online: { unitPrice: "1.01", total: "101.37" } }, { reason: "unknown" },
    ]);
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

  it("reads the parts of a price, and what the site's word says of a printing", () => {
    const { isSetupInPrint, axes, cells } = priceGrid(gridAnswer({
      axes: [axis("print_option", "Druck", [["Gravur", "Gravur"]], "print_option",
        { is_unprinted: false, print_colors: null, is_full_color: null, method_family: "engraving" })],
      cells: [partedCell({ print_option: "Gravur" }, 250, "3.27", "817.50", {
        item_total: "595.50", print_total: "192.00", setup_total: "25.00", other_components: [{ label: "Handling", total: "5.00" }],
      })],
    }));
    expect(isSetupInPrint).toBe(true);
    expect(axes[0]).toMatchObject({ group: "print_1", variants: [{ print: { isUnprinted: false, colors: null, isFullColor: null, method: "engraving" } }] });
    expect(cells[0]?.price).toEqual({
      unitPrice: "3.27", total: "817.50", goods: "595.50", print: "192.00", setup: "25.00", delivery: null, others: [{ label: "Handling", total: "5.00" }],
    });
    // The card's answer keeps its two sums: a large grid would be megabytes more
    expect(priceTable(priceGrid(gridAnswer({ cells: [partedCell({}, 250, "3.27", "817.50", { item_total: "595.50" })] })), null).rows[0]?.cells[1])
      .toEqual({ unitPrice: "3.27", total: "817.50" });
  });

  it("tells a grid of more cells than a card can show from one it cannot read", () => {
    const one = cell({}, 25, "2.60");
    expect(() => priceGrid(gridAnswer({ cells: Array.from({ length: 30_001 }, () => one) }))).toThrow(GridTooLarge);
  });

  it("stops on a grid of another shape rather than show a part of it", () => {
    const broken: Record<string, unknown>[] = [
      { currency: null }, { currency: "euro" }, { vat_included: "no" }, { scope: null }, { cells: {} }, { quantities: [{ quantity: "25" }] },
      { axes: [{ key: "print_option" }] }, { cells: [{ variant: { print_option: 1 }, quantity: 25 }] },
      { cells: [{ variant: {}, quantity: 25, price: { unit_price: 2.6, total: "65.00" } }] },
      { cells: [{ variant: {}, quantity: 25, price: { unit_price: "2,60", total: "65.00" } }] },
      { cells: [partedCell({}, 25, "2.60", "65.00", { setup_total: "25,00" })] },
      { cells: [partedCell({}, 25, "2.60", "65.00", { other_components: [{ label: "Handling" }] })] },
    ];
    for (const overrides of broken) expect(() => priceGrid(gridAnswer(overrides)), JSON.stringify(overrides)).toThrow(ScraperError);
    expect(() => priceGrid(null)).toThrow(ScraperError);
  });
});
