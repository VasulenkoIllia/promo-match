import { describe, expect, it } from "vitest";
import { priceRows } from "./price-rows";
import type { PriceTable, PriceTableCell } from "./prices-api";

const price = (unitPrice: string): PriceTableCell => ({ unitPrice, total: "1.00" });
const none = (reason: string): PriceTableCell => ({ reason });
const PRINT = { type: "print_option", label: "Veredelung" };
const PLACE = { type: "print_position", label: "Druckposition" };
const ARTICLE = { type: "article", label: "Artikel" };

function table(axes: PriceTable["axes"], ...rows: [(string | null)[], (PriceTableCell | null)[], number?][]): PriceTable {
  return { quantities: [50, 100], axes, rows: rows.map(([names, cells, repeat = 1]) => ({ names, cells, repeat })) };
}

const PRICED = [price("2.00"), price("1.00")];
const headsOf = (value: PriceTable) => priceRows(value).rows.map((row) => row.head?.name);

describe("priceRows", () => {
  it("names a row by its printing, with the place under it and the other choices by their names", () => {
    const { rows, shared } = priceRows(table([ARTICLE, PLACE, PRINT],
      [["rot", null, "Keine"], PRICED], [["rot", "Vorne", "Siebdruck"], PRICED], [["blau", "Vorne", "Siebdruck"], PRICED]));
    expect(shared).toEqual([]);
    expect(rows.map((row) => [row.head, row.details])).toEqual([
      [{ axis: null, name: "Keine" }, [{ axis: "Artikel", name: "rot" }]],
      [{ axis: null, name: "Siebdruck" }, [{ axis: "Artikel", name: "rot" }, { axis: null, name: "Vorne" }]],
      [{ axis: null, name: "Siebdruck" }, [{ axis: "Artikel", name: "blau" }, { axis: null, name: "Vorne" }]],
    ]);
  });

  it("says once what every row has, with its axis", () => {
    const { rows, shared } = priceRows(table([ARTICLE, PLACE, PRINT], [["rot", "Vorne", "Druck"], PRICED], [["rot", "Vorne", "Gravur"], PRICED]));
    expect(shared).toEqual([{ axis: "Artikel", name: "rot" }, { axis: "Druckposition", name: "Vorne" }]);
    expect(rows.map((row) => row.details)).toEqual([[], []]);
  });

  it("keeps the names of a lone row, and of rows nothing tells apart", () => {
    const lone = priceRows(table([ARTICLE, PRINT], [["rot", "Druck"], PRICED]));
    expect([lone.shared, lone.rows[0]?.head?.name, lone.rows[0]?.details]).toEqual([[], "Druck", [{ axis: "Artikel", name: "rot" }]]);
    const twins = priceRows(table([PRINT, PLACE], [["Druck", "Vorne"], PRICED], [["Druck", "Vorne"], PRICED, 2]));
    expect(twins.shared).toEqual([]);
    expect(twins.rows.map((row) => [row.head?.name, row.repeat])).toEqual([["Druck", 1], ["Druck", 2]]);
    expect(new Set(twins.rows.map((row) => row.id)).size).toBe(2);
  });

  it("names every choice of a site without a kind of printing, the places of its surcharges too", () => {
    const front = { type: "print_position", label: "Vorderseite" };
    const back = { type: "print_position", label: "Rückseite" };
    const { rows } = priceRows(table([front, back], [["ohne Druck", "ohne Druck"], PRICED], [["ohne Druck", "mittig"], PRICED], [["Brust", "ohne Druck"], PRICED]));
    expect(rows.map((row) => [row.head, row.details[0]])).toEqual([
      [{ axis: "Vorderseite", name: "ohne Druck" }, { axis: "Rückseite", name: "ohne Druck" }],
      [{ axis: "Vorderseite", name: "ohne Druck" }, { axis: "Rückseite", name: "mittig" }],
      [{ axis: "Vorderseite", name: "Brust" }, { axis: "Rückseite", name: "ohne Druck" }],
    ]);
  });

  it("has a row without a name for a product without choices", () => {
    expect(priceRows(table([], [[], PRICED])).rows).toMatchObject([{ head: null, details: [], reason: null }]);
  });

  it("lists what is not offered now apart, each name once with its count", () => {
    const gone = [none("not_offered"), none("not_offered")];
    const { rows, shared, unoffered } = priceRows(table([ARTICLE, PRINT], [["rot", "Druck"], PRICED], [["blau", null], gone], [["blau", null], gone, 2], [["grau", null], gone]));
    expect([rows.length, shared, unoffered]).toEqual([1, [], ["blau (2)", "grau"]]);
    expect(priceRows(table([ARTICLE], [["blau"], gone]))).toEqual({ rows: [], shared: [], unoffered: ["blau"] });
    const paper = { type: "material", label: "Papier" };
    expect(priceRows(table([paper, ARTICLE], [["matt", "A4"], gone])).unoffered).toEqual(["Papier: matt, Artikel: A4"]);
    // One quantity it is offered at keeps the row
    expect(headsOf(table([ARTICLE], [["rot"], PRICED], [["blau"], [none("not_offered"), price("1.00")]]))).toEqual(["rot", "blau"]);
  });

  it("has one word for a row of one reason, a product without choices that is not offered among them", () => {
    const { rows } = priceRows(table([ARTICLE, PRINT], [["rot", null], [none("on_request"), none("on_request")]], [["blau", null], [none("below_minimum"), null]]));
    expect(rows.map((row) => row.reason)).toEqual(["on_request", null]);
    expect(priceRows(table([], [[], [none("not_offered"), none("not_offered")]]))).toMatchObject({ rows: [{ head: null, reason: "not_offered" }], unoffered: [] });
  });
});
