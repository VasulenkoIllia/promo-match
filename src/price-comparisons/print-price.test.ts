import { describe, expect, it } from "vitest";
import { axis, cell, gridAnswer, partedCell } from "../competitors/price-fixture.js";
import { priceGrid } from "../competitors/price-grid.js";
import type { CompetitorCode } from "../competitors/supplier-codes.js";
import type { ComparisonPrinting } from "../generated/prisma/enums.js";
import { isInEarlier, type PrintAnswer, printPrices, withEarlier } from "./print-price.js";

const COLLECTED_AT = "2026-12-29T10:00:00.000Z";
const word = (key: string, normalized: object) => ({ key, label: key, normalized });
const NONE = word("ohne", { is_unprinted: true, print_colors: 0, is_full_color: false, method_family: null });
const ONE = word("1-farbig", { is_unprinted: false, print_colors: 1, is_full_color: false, method_family: "pad_print" });
const LASER = word("Laser", { is_unprinted: false, print_colors: null, is_full_color: null, method_family: "engraving" });
const SCREEN = word("Siebdruck", { is_unprinted: false, print_colors: null, is_full_color: null, method_family: "screen_print" });

const optionAxis = (...variants: object[]) => ({ key: "print_option", type: "print_option", group: "print_1", label: "Druck", variants });
const AXES = [axis("article", "Artikel", [["1", "rot"], ["2", "blau"]]), optionAxis(NONE, ONE), axis("print_position", "Position", [["Vorne", "Vorne"], ["Hinten", "Hinten"]])];

interface Asked {
  competitor?: CompetitorCode;
  printing?: ComparisonPrinting;
  quantities?: number[];
  onlinePercent?: number | null;
  isComplete?: boolean;
}

function pricesOf(overrides: Record<string, unknown>, asked: Asked = {}) {
  const { competitor = "competitor-c", printing = "one_color", quantities = [250], onlinePercent = null, isComplete = true } = asked;
  const grid = priceGrid(gridAnswer({ setup_in_print_total: false, axes: AXES, ...overrides }));
  return printPrices({ grid, collectedAt: COLLECTED_AT, isComplete }, { competitor, printing, quantities, onlinePercent });
}

const partsOf = (overrides: Record<string, unknown>, asked?: Asked) => {
  const [price] = pricesOf(overrides, asked);
  return price?.kind === "collected" ? price.parts.map(({ kind, name, amount }) => [name ?? kind, amount]) : price;
};

describe("printPrices", () => {
  it("gives the cheapest article and place of the printing asked for, with the site's names and every part", () => {
    const parts = { item_total: "500.00", print_total: "100.00", setup_total: "25.00", other_components: [{ label: "Handling", total: "5.00" }] };
    const [price] = pricesOf({
      cells: [
        partedCell({ article: "1", print_option: "1-farbig", print_position: "Hinten" }, 250, "2.60", "650.00", { ...parts, print_total: "120.00" }),
        partedCell({ article: "2", print_option: "1-farbig", print_position: "Vorne" }, 250, "2.52", "630.00", parts),
        // Cheaper, and of another printing
        partedCell({ article: "1", print_option: "ohne" }, 250, "2.00", "500.00", { item_total: "500.00" }),
      ],
    }, { onlinePercent: 3 });
    expect(price).toEqual({
      kind: "collected", amount: "2.52", currency: "EUR", isLowest: true, total: "630.00", prints: ["1-farbig", "Vorne"],
      parts: [
        { kind: "goods", name: null, amount: "2" }, { kind: "print", name: null, amount: "0.4" }, { kind: "setup", name: null, amount: "0.1" },
        { kind: "other", name: "Handling", amount: "0.02" },
      ],
      // 630.00 less 3% is 611.10, 2.4444 a piece
      online: { percent: 3, amount: "2.44" },
      isDeliveryIncluded: false, isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt: COLLECTED_AT,
      // Each place apart (print-places.test.ts)
      places: [expect.objectContaining({ amount: "2.60", places: ["Hinten"] }), expect.objectContaining({ amount: "2.52", places: ["Vorne"] })],
    });
  });

  describe("what a price is made of, site by site", () => {
    const run = (unitPrice: string, total: string, parts: object, option = "1-farbig") =>
      ({ cells: [partedCell({ print_option: option }, 250, unitPrice, total, parts)] });

    it("competitor-a: the setup is in the printing, and without printing that line is a handling; the delivery stays in", () => {
      const parts = { item_total: "250.00", print_total: "50.00", shipping_total: "0.00" };
      const printed = pricesOf({ setup_in_print_total: true, ...run("1.20", "300.00", parts) }, { competitor: "competitor-a" });
      expect(printed).toMatchObject([{ amount: "1.20", isDeliveryIncluded: true, parts: [{ kind: "goods", amount: "1" }, { kind: "print-setup", amount: "0.2" }] }]);
      expect(partsOf({ setup_in_print_total: true, ...run("1.01", "252.50", { ...parts, print_total: "2.50" }, "ohne") }, { competitor: "competitor-a", printing: "none" }))
        .toEqual([["goods", "1"], ["handling", "0.01"]]);
    });

    it("competitor-d: one sum for the product with its printing, the setup apart", () => {
      expect(partsOf(run("1.30", "325.00", { setup_total: "25.00", other_components: [{ label: "Zwischensumme", total: "300.00" }] }), { competitor: "competitor-d" }))
        .toEqual([["goods-print", "1.2"], ["setup", "0.1"]]);
      expect(partsOf(run("1.20", "300.00", { other_components: [{ label: "Zwischensumme", total: "300.00" }] }, "ohne"), { competitor: "competitor-d", printing: "none" }))
        .toEqual([["goods", "1.2"]]);
    });

    it("competitor-e: one sum for everything, the delivery in it", () => {
      const all = run("1.20", "300.00", { setup_total: "0.00", shipping_total: "0.00", other_components: [{ label: "All-in", total: "300.00" }] });
      expect(pricesOf(all, { competitor: "competitor-e" })).toMatchObject([{ amount: "1.20", total: "300.00", isDeliveryIncluded: true }]);
      expect(partsOf(all, { competitor: "competitor-e" })).toEqual([["goods-print", "1.2"], ["setup", "0"]]);
    });

    it("competitor-f: a delivery with a price of its own is taken out, and a surcharge may lower the price", () => {
      const parts = { other_components: [{ label: "Basispreis", total: "300.00" }, { label: "Produktionszeit: 9 Tage", total: "-12.50" }] };
      expect(pricesOf(run("1.18", "295.00", { ...parts, shipping_total: "7.50" }), { competitor: "competitor-f" })).toEqual([expect.objectContaining({
        amount: "1.15", total: "287.5000", isDeliveryIncluded: false,
        parts: [{ kind: "goods-print", name: null, amount: "1.2" }, { kind: "other", name: "Produktionszeit: 9 Tage", amount: "-0.05" }],
      })]);
      expect(pricesOf(run("1.15", "287.50", { ...parts, shipping_total: "0.00" }), { competitor: "competitor-f" }))
        .toMatchObject([{ amount: "1.15", total: "287.50", isDeliveryIncluded: true }]);
    });
  });

  it("writes a surcharge too small for a piece as nothing, without a sign", () => {
    expect(partsOf({ cells: [partedCell({ print_option: "1-farbig" }, 500, "1.20", "599.99", {
      item_total: "600.00", other_components: [{ label: "Rabatt", total: "-0.01" }],
    })] }, { quantities: [500] })).toEqual([["goods", "1.2"], ["Rabatt", "0"]]);
  });

  it("orders by the run without the delivery, not by the site's price per piece", () => {
    const base = (total: string) => ({ other_components: [{ label: "Basispreis", total }] });
    expect(pricesOf({
      cells: [
        partedCell({ article: "1", print_option: "1-farbig" }, 100, "3.10", "310.00", { ...base("300.00"), shipping_total: "10.00" }),
        partedCell({ article: "2", print_option: "1-farbig" }, 100, "3.05", "305.00", { ...base("305.00"), shipping_total: "0.00" }),
      ],
    }, { competitor: "competitor-f", quantities: [100] })).toMatchObject([{ amount: "3", isLowest: true }]);
  });

  describe("a quantity or a printing without a price", () => {
    const printed = (quantity: number, unitPrice: string | null, reason?: string) =>
      cell({ print_option: "1-farbig", print_position: "Vorne" }, quantity, unitPrice, reason);

    it("never takes another quantity's price: says which were collected, the nearest of many", () => {
      expect(pricesOf({ cells: [printed(100, "3.00"), printed(500, "2.00")] })).toEqual([{ kind: "quantity-not-collected", quantities: [100, 500], isAll: true }]);
      const many = [25, 50, 100, 200, 500, 1000].map((quantity) => printed(quantity, "2.00"));
      expect(pricesOf({ cells: many }, { quantities: [250, 2000] })).toEqual([
        { kind: "quantity-not-collected", quantities: [200, 500], isAll: false }, { kind: "quantity-not-collected", quantities: [1000], isAll: false },
      ]);
    });

    it("gives the site's reason, of the printing or of the product as a whole", () => {
      expect(pricesOf({ cells: [printed(100, "3.00"), printed(10, null, "below_minimum")] }, { quantities: [10] })).toEqual([{ kind: "site-reason", reason: "below_minimum" }]);
      // One that could not be read may have a price
      expect(pricesOf({ cells: [printed(250, null, "not_offered"), printed(250, null, "failed")] })).toEqual([{ kind: "site-reason", reason: "failed" }]);
      expect(pricesOf({ cells: [printed(100, "3.00"), cell({ article: "1" }, 10, null, "below_minimum")] }, { quantities: [10] }))
        .toEqual([{ kind: "site-reason", reason: "below_minimum" }]);
      expect(pricesOf({ cells: [cell({ article: "1" }, 250, null, "not_offered")] })).toEqual([{ kind: "site-reason", reason: "not_offered" }]);
    });

    it("never takes another quantity's reason: says which were collected, unless the choice is not sold at all", () => {
      for (const reason of ["below_minimum", "above_maximum", "not_at_quantity", "on_request", "failed"]) {
        expect(pricesOf({ cells: [printed(333, null, reason)] }, { quantities: [250, 333] }))
          .toEqual([{ kind: "quantity-not-collected", quantities: [333], isAll: true }, { kind: "site-reason", reason }]);
      }
      expect(pricesOf({ cells: [printed(333, null, "not_offered")] })).toEqual([{ kind: "site-reason", reason: "not_offered" }]);
      // Of the product as a whole
      const whole = [cell({ article: "1" }, 10, null, "below_minimum"), cell({ article: "1" }, 250, null, "not_at_quantity")];
      expect(pricesOf({ cells: whole }, { quantities: [250, 500] }))
        .toEqual([{ kind: "site-reason", reason: "not_at_quantity" }, { kind: "quantity-not-collected", quantities: [10, 250], isAll: true }]);
    });

    it("names the printings whose words do not tell, and never passes a price of theirs for the one asked for", () => {
      const axes = [optionAxis(NONE, SCREEN, LASER)];
      const cells = [cell({ print_option: "Siebdruck" }, 250, "3.00"), cell({ print_option: "Laser" }, 250, "2.00")];
      const [unnamed] = pricesOf({ axes, cells });
      // Apart, as what the site has near (owner's decision 2026-12-30), and the laser, surely another printing, not among it
      expect(unnamed).toMatchObject({ kind: "print-unnamed", prints: ["Siebdruck"], near: { places: [{ print: "Siebdruck", amount: "3.00", others: [] }] } });
      expect(unnamed).not.toHaveProperty("amount");
      expect(pricesOf({ axes, cells }, { printing: "engraving" })).toMatchObject([{ kind: "collected", amount: "2.00", prints: ["Laser"] }]);
      // The grid is whole and names every printing
      expect(pricesOf({ axes, cells }, { printing: "none" })).toEqual([{ kind: "print-absent" }]);
      // No word of a printing at all
      expect(pricesOf({ axes: [], cells: [cell({}, 250, "3.00")] }))
        .toMatchObject([{ kind: "print-unnamed", prints: [], near: { places: [{ print: "", places: [], areaMm: null, amount: "3.00" }] } }]);
      expect(pricesOf({ axes: [], cells: [cell({}, 250, "3.00")] }, { printing: "none" })).toEqual([{ kind: "print-unnamed", prints: [] }]);
    });

    it("does not ask again for a quantity the site has a word on for the whole product", () => {
      const axes = [optionAxis(SCREEN)];
      const cells = [cell({ print_option: "Siebdruck" }, 250, "3.00"), cell({}, 10, null, "below_minimum")];
      expect(pricesOf({ axes, cells }, { quantities: [10] })).toEqual([{ kind: "site-reason", reason: "below_minimum" }]);
    });

    it("asks for a quantity of a printing the site does not tell of as of any other, since its prices are shown too", () => {
      const axes = [optionAxis(SCREEN)];
      const cells = [cell({ print_option: "Siebdruck" }, 250, "3.00"), cell({ print_option: "Siebdruck" }, 10, null, "below_minimum")];
      expect(pricesOf({ axes, cells }, { quantities: [10, 100, 250] })).toMatchObject([
        { kind: "site-reason", reason: "below_minimum" }, { kind: "quantity-not-collected", quantities: [10, 250], isAll: true }, { kind: "print-unnamed" },
      ]);
    });

    it("does not say a printing is absent where only a part of the site's prices was collected", () => {
      const cells = [cell({ print_option: "Laser" }, 250, "2.00")];
      const axes = [optionAxis(LASER)];
      expect(pricesOf({ axes, cells })).toMatchObject([{ kind: "print-absent", near: { places: [{ print: "Laser", amount: "2.00" }] } }]);
      expect(pricesOf({ axes, cells }, { isComplete: false })).toEqual([{ kind: "print-not-collected" }]);
      const scope = { quantities: [], site_quantities: true, axes: { print_option: ["Laser"] } };
      expect(pricesOf({ axes, cells, scope })).toEqual([{ kind: "print-not-collected" }]);
      // And beside a price says that a cheaper printing of the kind may be among the rest
      expect(pricesOf({ axes, cells, scope }, { printing: "engraving" })).toMatchObject([{ kind: "collected", isNarrow: true }]);
    });

    it("says that another collection would bring no more, once the fewest quantities were too many choices", () => {
      const asked = { competitor: "competitor-f", isComplete: false } as const;
      const cells = [cell({ print_option: "Laser" }, 250, "2.00")];
      const own = { quantities: [250], site_quantities: false, axes: null };
      expect(pricesOf({ axes: [optionAxis(LASER)], cells, scope: own }, asked)).toEqual([{ kind: "print-not-collected", isLeftOut: true }]);
      // Of the whole scale: fewer quantities leave room for more choices
      expect(pricesOf({ axes: [optionAxis(LASER)], cells }, asked)).toEqual([{ kind: "print-not-collected" }]);
      const more = { ...own, quantities: [100, 250] };
      expect(pricesOf({ axes: [optionAxis(LASER)], cells, scope: more }, asked)).toEqual([{ kind: "print-not-collected" }]);
      // Cells the service could not read may be read the next time
      const unread = [...cells, cell({ print_option: "Laser" }, 250, null, "failed")];
      expect(pricesOf({ axes: [optionAxis(LASER)], cells: unread, scope: own }, asked)).toEqual([{ kind: "print-not-collected" }]);
    });
  });
});

describe("withEarlier", () => {
  const missing: PrintAnswer = { kind: "quantity-not-collected", quantities: [250], isAll: true };
  const newer = pricesOf({ cells: [cell({ print_option: "1-farbig" }, 250, "2.00")] }, { quantities: [100, 250, 500] });
  const earlier = pricesOf({
    cells: [cell({ print_option: "1-farbig" }, 100, "3.00"), cell({ print_option: "1-farbig" }, 250, "2.90"), cell({ print_option: "1-farbig" }, 10, "9.00")],
  }, { quantities: [100, 250, 500] });

  it("keeps an earlier price of a quantity the newer collection was not asked for, and no other", () => {
    expect(isInEarlier(newer)).toBe(true);
    const answers = withEarlier(newer, earlier);
    expect(answers).toMatchObject([{ kind: "collected", amount: "3.00" }, { kind: "collected", amount: "2.00" }, missing]);
  });

  it("takes an earlier price of a printing the site does not tell of, and not the word alone", () => {
    const [unnamed] = pricesOf({ axes: [optionAxis(SCREEN)], cells: [cell({ print_option: "Siebdruck" }, 250, "3.00")] });
    expect(withEarlier([missing], unnamed ? [unnamed] : [])).toEqual([unnamed]);
    expect(withEarlier([missing], [{ kind: "print-unnamed", prints: ["Siebdruck"] }])).toEqual([missing]);
  });

  it("does not take an earlier reason of the whole product over the newer one", () => {
    expect(withEarlier([missing], [{ kind: "print-absent" }])).toEqual([missing]);
    expect(withEarlier([{ kind: "print-absent" }], [earlier[0] ?? missing])).toEqual([{ kind: "print-absent" }]);
    expect(isInEarlier([{ kind: "print-absent" }, { kind: "site-reason", reason: "failed" }])).toBe(false);
  });
});
