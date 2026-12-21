import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { strickerPrices, strickerStock } from "./offer.js";

describe("strickerPrices", () => {
  it("writes the scale as net prices in EUR, the smallest step primary (92070 as the account shows it)", () => {
    const checks = new Checks();
    const row = { MinQt1: 250, Price1: 0.639, MinQt2: 1, Price2: 0.652, MinQt3: 1000, Price3: 0.626, MinQt4: null, Price4: null, YourPrice: null };
    expect(strickerPrices(row, "92070-101", checks)).toEqual([
      { kind: "net", currency: "EUR", minQuantity: 1, amount: "0.652", isPrimary: true, validUntil: null },
      { kind: "net", currency: "EUR", minQuantity: 250, amount: "0.639", isPrimary: false, validUntil: null },
      { kind: "net", currency: "EUR", minQuantity: 1000, amount: "0.626", isPrimary: false, validUntil: null },
    ]);
    expect(checks.counts).toEqual({});
  });

  it("does not write YourPrice apart and counts one that differs from the first price", () => {
    const same = new Checks();
    expect(strickerPrices({ MinQt1: 1, Price1: 0.342, YourPrice: 0.342 }, "11081-105", same)).toHaveLength(1);
    expect(same.counts).toEqual({});
    const other = new Checks();
    strickerPrices({ MinQt1: 1, Price1: 0.342, YourPrice: 0.3 }, "11081-105", other);
    expect(other.counts).toEqual({ "YourPrice other than the first price, not written": 1 });
  });

  it("counts a step without a quantity, a price of 0 or a repeated quantity, and gives no price for an empty scale", () => {
    const checks = new Checks();
    const prices = strickerPrices({ MinQt1: 1, Price1: 2, MinQt2: 1, Price2: 1.5, MinQt3: null, Price3: 1, MinQt4: 50, Price4: 0 }, "X-1", checks);
    expect(prices.map((price) => price.amount)).toEqual(["2"]);
    expect(checks.counts).toEqual({
      "price steps with a repeated quantity, the first taken": 1, "price steps without a quantity or a price": 2,
    });
    expect(strickerPrices({ MinQt1: null, Price1: null }, "X-2", new Checks())).toEqual([]);
  });
});

describe("strickerStock", () => {
  it("takes the total with up to six arrivals by date, a blank pair left out", () => {
    const checks = new Checks();
    const row = {
      Quantity: 807, NextQuantity1: 2200, NextDate1: "2027-06-17", NextQuantity2: 3000, NextDate2: "2027-05-31",
      NextQuantity3: null, NextDate3: "",
    };
    expect(strickerStock(row, "92070-101", "2026-12-21T15:52:05.000Z", checks)).toEqual({
      inStock: 807, reserved: null, onOrder: null, nextArrivalQuantity: 3000, nextArrivalDate: "2027-05-31", leadTime: null,
      arrivals: [{ quantity: 3000, date: "2027-05-31" }, { quantity: 2200, date: "2027-06-17" }],
      sourceUpdatedAt: "2026-12-21T15:52:05.000Z",
    });
    expect(checks.counts).toEqual({});
  });

  it("counts a quantity that does not read or is negative, and an arrival date that does not read", () => {
    const checks = new Checks();
    expect(strickerStock({ Quantity: "many" }, "A-1", null, checks)).toBeNull();
    expect(strickerStock({ Quantity: -3 }, "A-2", null, checks)).toBeNull();
    expect(strickerStock(undefined, "A-3", null, checks)).toBeNull();
    const stock = strickerStock({ Quantity: 0, NextQuantity1: 10, NextDate1: "17/02/2027" }, "A-4", null, checks);
    expect(stock?.arrivals).toEqual([{ quantity: 10, date: null }]);
    expect(checks.counts).toEqual({
      "unreadable stock quantities": 1, "variants left without stock: the quantity does not read": 1,
      "negative stock quantities": 1, "unreadable arrival dates": 1, "arrivals without a date or quantity": 1,
    });
  });
});
