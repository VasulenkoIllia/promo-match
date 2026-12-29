import { describe, expect, it } from "vitest";
import { axis, cell, gridAnswer } from "./price-fixture.js";
import { priceGrid } from "./price-grid.js";
import { gridGap, gridTerms } from "./price-sites.js";

const GRID = priceGrid(gridAnswer());

describe("gridTerms", () => {
  it("says of each site what its price holds", () => {
    expect((["competitor-a", "competitor-c", "competitor-d", "competitor-e", "competitor-f", "competitor-g"] as const).map((code) => gridTerms(code, GRID)))
      .toEqual(["all-in", "no-delivery", "no-delivery", "all-in", "options-delivered", "no-delivery"]);
  });

  it("tells competitor-b's price with the printing from one without it by the grid itself", () => {
    const of = (isUnprinted: unknown) => gridTerms("competitor-b", priceGrid(gridAnswer({
      axes: [axis("print_option", "Werbung", [["x", "x"]], "print_option", { is_unprinted: isUnprinted })], cells: [cell({ print_option: "x" }, 250, "1.00")],
    })));
    expect([of(true), of(false), of(null), of("yes")]).toEqual(["unprinted", "printed-setup-unknown", null, null]);
  });
});

describe("gridGap", () => {
  const unread = priceGrid(gridAnswer({ cells: [cell({}, 25, null, "failed"), cell({}, 250, "2.40")] }));

  it("is none of a whole grid, and names the cells that could not be read", () => {
    expect(gridGap("competitor-f", true, GRID)).toBeNull();
    expect([gridGap("competitor-a", false, unread), gridGap("competitor-f", false, unread)]).toEqual(["unread", "unread-or-more"]);
  });

  it("tells a product too large for one collection from a check that failed", () => {
    expect([gridGap("competitor-f", false, GRID), gridGap("competitor-a", false, GRID)]).toEqual(["left-out", "unconfirmed"]);
  });
});
