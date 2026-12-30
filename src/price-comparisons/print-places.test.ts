import { describe, expect, it } from "vitest";
import { cell, gridAnswer } from "../competitors/price-fixture.js";
import { priceGrid } from "../competitors/price-grid.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";
import { type PlacePrice, printPrices } from "./print-price.js";

const word = (key: string, normalized: object = {}) => ({ key, label: key, normalized });
const print = (key: string, colors: number | null, method: string, isUnprinted = false) =>
  word(key, { is_unprinted: isUnprinted, print_colors: colors, is_full_color: false, method_family: method });
const place = (key: string, area_mm: number[] | null) => word(key, { area_mm });
const axisOf = (type: string, group: string | null, variants: object[]) => ({ key: type, type, group, label: type, variants });

const ARTICLES = axisOf("article", null, [word("schwarz (+2)"), word("rosa")]);
const PRINTS = axisOf("print_option", "print_1", [
  print("Keine", 0, "", true), print("Tampondruck 1", 1, "pad_print"), print("Siebdruck 1", 1, "screen_print"), print("Transfer 1", 1, "transfer"),
  print("Siebdruck 2", 2, "screen_print"), print("Transfer", null, "transfer"), word("keine Auswahl"),
]);
const PLACES = axisOf("print_position", "print_1", [
  place("hinten (80 x 35 mm)", [80, 35]), place("Gurt (10 x 50 mm)", [10, 50]), place("Segment 1", [210, 210]), place("Segment 2", [210, 210]),
  place("rund", [50]), place("rundum", null),
]);

const at = (article: string, option: string, position: string, unitPrice: string | null) =>
  cell({ article, print_option: option, print_position: position }, 50, unitPrice);

function placesOf(cells: object[], printing: ComparisonPrinting = "one_color"): PlacePrice[] {
  const grid = priceGrid(gridAnswer({ axes: [ARTICLES, PRINTS, PLACES], cells }));
  const [answer] = printPrices({ grid, collectedAt: "2026-12-30T19:51:20.000Z", isComplete: true },
    { competitor: "competitor-c", printing, quantities: [50], onlinePercent: null });
  if (answer?.kind === "collected") return answer.places ?? [];
  return answer?.kind === "print-absent" || answer?.kind === "print-unnamed" ? answer.near?.places ?? [] : [];
}

describe("the prices of each place of a printing", () => {
  it("gives every place its own lowest price, never the cheapest place's, and its size whatever the order of the sides", () => {
    const places = placesOf([at("rosa", "Tampondruck 1", "hinten (80 x 35 mm)", "6.70"), at("rosa", "Tampondruck 1", "Gurt (10 x 50 mm)", "6.11")]);
    expect(places).toMatchObject([
      { areaMm: [35, 80], places: ["hinten (80 x 35 mm)"], print: "Tampondruck 1", amount: "6.70", isLowest: false, choices: [], others: [] },
      { areaMm: [10, 50], places: ["Gurt (10 x 50 mm)"], amount: "6.11", total: "305.50" },
    ]);
  });

  it("says which articles the price is of and what the other techniques of the place cost, the cheapest first", () => {
    const [only] = placesOf([
      at("schwarz (+2)", "Transfer 1", "hinten (80 x 35 mm)", "7.76"), at("schwarz (+2)", "Siebdruck 1", "hinten (80 x 35 mm)", "6.85"),
      at("rosa", "Tampondruck 1", "hinten (80 x 35 mm)", "6.11"), at("rosa", "Transfer 1", "hinten (80 x 35 mm)", "7.96"),
      // Of another printing, and no price
      at("rosa", "Siebdruck 2", "hinten (80 x 35 mm)", "5.00"), at("schwarz (+2)", "Tampondruck 1", "hinten (80 x 35 mm)", null),
    ]);
    expect(only).toMatchObject({
      amount: "6.11", isLowest: true, print: "Tampondruck 1", choices: ["rosa"], unlisted: 0,
      others: [{ print: "Siebdruck 1", amount: "6.85", isLowest: false }, { print: "Transfer 1", amount: "7.76", isLowest: true }],
    });
  });

  it("does not name a technique for articles another one of the same price is of", () => {
    const [only] = placesOf([
      at("rosa", "Tampondruck 1", "rund", "6.11"), at("schwarz (+2)", "Siebdruck 1", "rund", "6.11"), at("schwarz (+2)", "Tampondruck 1", "rund", "9.00"),
    ]);
    expect(only).toMatchObject({ print: "Tampondruck 1", choices: ["rosa"], others: [{ print: "Siebdruck 1", amount: "6.11" }] });
  });

  it("names of the places of one size those the price is of", () => {
    expect(placesOf([at("rosa", "Siebdruck 1", "Segment 1", "7.63"), at("rosa", "Siebdruck 1", "Segment 2", "9.00")]))
      .toMatchObject([{ places: ["Segment 1"], amount: "7.63", isLowest: true }]);
  });

  it("names no article where the price is the same for all of them", () => {
    const both = ["schwarz (+2)", "rosa"].map((article) => at(article, "Tampondruck 1", "rund", "3.00"));
    expect(placesOf(both)).toMatchObject([{ areaMm: [50], isLowest: false, choices: [] }]);
  });

  it("takes places of one size as one, by all their names, and those of no size each by its own", () => {
    const sized = ["Segment 1", "Segment 2"].map((position) => at("rosa", "Siebdruck 1", position, "7.63"));
    expect(placesOf([...sized, at("rosa", "Siebdruck 1", "rundum", "9.00")])).toMatchObject([
      { areaMm: [210, 210], places: ["Segment 1", "Segment 2"], amount: "7.63" }, { areaMm: null, places: ["rundum"], amount: "9.00" },
    ]);
  });

  it("gives the other printings of a site without the one asked for, and never the product without printing", () => {
    const places = placesOf([cell({ article: "rosa", print_option: "Keine" }, 50, "4.22"), at("rosa", "Siebdruck 2", "Gurt (10 x 50 mm)", "9.31")], "engraving");
    expect(places).toMatchObject([{ areaMm: [10, 50], print: "Siebdruck 2", amount: "9.31" }]);
  });

  it("marks the prices that may be of another printing: untold, surely another, or perhaps none at all", () => {
    const untold = [at("rosa", "Transfer", "rund", "3.00")];
    expect(placesOf(untold)).toMatchObject([{ doubt: "unnamed", amount: "3.00" }]);
    expect(placesOf([at("rosa", "Siebdruck 2", "rund", "3.00")])).toMatchObject([{ doubt: "other" }]);
    expect(placesOf([at("rosa", "keine Auswahl", "rund", "2.00")])).toMatchObject([{ doubt: "unprinted", amount: "2.00" }]);
    // The one that may be the bare product is cheaper, and is not taken for a printing
    expect(placesOf([...untold, at("rosa", "keine Auswahl", "rund", "2.00")])).toMatchObject([{ doubt: "unnamed", amount: "3.00" }]);
  });

  it("gives a place without the printing its untold one, and never beside a price of the printing", () => {
    const places = placesOf([
      at("rosa", "Tampondruck 1", "rund", "6.11"), at("rosa", "Transfer", "rund", "3.00"), at("rosa", "Transfer", "Segment 1", "8.00"),
      at("rosa", "keine Auswahl", "rundum", "2.00"), at("rosa", "Siebdruck 2", "Gurt (10 x 50 mm)", "9.00"),
    ]);
    expect(places).toMatchObject([{ areaMm: [50], amount: "6.11", others: [] }, { areaMm: [210, 210], amount: "8.00", doubt: "unnamed" }]);
    expect(places).toHaveLength(2);
    expect(places[0]).not.toHaveProperty("doubt");
  });

  it("counts the techniques it does not list", () => {
    const names = Array.from({ length: 9 }, (_each, index) => `Technik ${index}`);
    const axes = [axisOf("print_option", "print_1", names.map((name) => print(name, 1, "transfer"))), PLACES];
    const grid = priceGrid(gridAnswer({ axes, cells: names.map((name, index) => cell({ print_option: name, print_position: "rund" }, 50, `${index + 1}.00`)) }));
    const [answer] = printPrices({ grid, collectedAt: "2026-12-30T19:51:20.000Z", isComplete: true },
      { competitor: "competitor-c", printing: "one_color", quantities: [50], onlinePercent: null });
    expect(answer).toMatchObject({ places: [{ amount: "1.00", others: Array.from({ length: 5 }, (_each, index) => ({ amount: `${index + 2}.00` })), unlisted: 3 }] });
  });
});
