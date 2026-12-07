import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { isoWeekMonday, macmaStock, stockFileWarning, weekMonday } from "./stock.js";

// Last-Modified of both files on 2026-12-07, a Monday of week 50
const WRITTEN_AT = new Date("2026-12-07T03:37:32Z");

function record(totals: Partial<Record<string, string>>): Record<string, string> {
  return {
    ARTIKELNR: "1219403", KW1: "50", STOCK1: "0", KW2: "51", STOCK2: "0", KW3: "52", STOCK3: "0", KW4: "53", STOCK4: "0",
    NEAR_FUTURE: "0", FUTURE: "0", RESERVATION: "0", ...totals,
  };
}

describe("isoWeekMonday", () => {
  it("gives the Monday of an ISO week, and no week 53 in a year of 52", () => {
    expect(isoWeekMonday(2026, 1)?.toISOString()).toBe("2025-12-29T00:00:00.000Z");
    expect(isoWeekMonday(2026, 50)?.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(isoWeekMonday(2026, 53)?.toISOString()).toBe("2026-12-28T00:00:00.000Z");
    expect(isoWeekMonday(2027, 1)?.toISOString()).toBe("2027-01-04T00:00:00.000Z");
    expect(isoWeekMonday(2027, 53)).toBeNull();
    expect(isoWeekMonday(2026, 0)).toBeNull();
    expect(isoWeekMonday(2026, 54)).toBeNull();
  });
});

describe("weekMonday", () => {
  it("places the week nearest to the file, over the turn of the year", () => {
    expect([50, 51, 52, 53].map((week) => weekMonday(week, WRITTEN_AT))).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
    const lateDecember = new Date("2026-12-21T04:00:00Z");
    expect([52, 53, 1, 2].map((week) => weekMonday(week, lateDecember))).toEqual(["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]);
    // Week 53 of 2026 seen from January 2027, which has 52: the week just gone
    expect(weekMonday(53, new Date("2027-01-04T04:00:00Z"))).toBe("2026-12-28");
    expect(weekMonday(54, WRITTEN_AT)).toBeNull();
  });
});

describe("stockFileWarning", () => {
  const file = (updatedAt: string | null) => ({
    tag: "STOCK_MACMA", dataSet: { records: [], unreadRecords: 0, repairedValues: 0 }, updatedAt, readAt: "2026-12-08T23:17:00.000Z",
  });

  it("says when the file is older than a missed morning rebuild, or gives no time", () => {
    expect(stockFileWarning(file("2026-12-08T03:37:32.000Z"))).toBeUndefined();
    expect(stockFileWarning(file("2026-12-07T03:37:32.000Z"))).toBe("STOCK_MACMA file is 43 h old");
    expect(stockFileWarning(file(null))).toBe("STOCK_MACMA file sent no readable Last-Modified: its weeks are placed from the time it was read");
  });
});

describe("macmaStock", () => {
  it("takes STOCK1 as the stock now and each rise after it as an arrival, the weeks dated, the later two not", () => {
    const checks = new Checks();
    const stock = macmaStock(record({
      STOCK1: "100", STOCK2: "100", STOCK3: "150", STOCK4: "175", NEAR_FUTURE: "200", FUTURE: "1200", RESERVATION: "40",
    }), WRITTEN_AT, "2026-12-07T03:37:32.000Z", checks);
    expect(stock).toEqual({
      inStock: 100, reserved: 40, onOrder: null, nextArrivalQuantity: 50, nextArrivalDate: "2026-12-21", leadTime: null,
      arrivals: [
        { date: "2026-12-21", quantity: 50 }, { date: "2026-12-28", quantity: 25 },
        { date: null, quantity: 25 }, { date: null, quantity: 1000 },
      ],
      sourceUpdatedAt: "2026-12-07T03:37:32.000Z",
    });
    expect(checks.counts).toEqual({});
  });

  it("gives no arrival for flat totals and counts a total that falls, the next rise from the lower one", () => {
    const checks = new Checks();
    const flat = macmaStock(record({ STOCK1: "7", STOCK2: "7", STOCK3: "7", STOCK4: "7", NEAR_FUTURE: "7", FUTURE: "7" }),
      WRITTEN_AT, null, checks);
    expect(flat).toMatchObject({ inStock: 7, arrivals: [], nextArrivalQuantity: null, nextArrivalDate: null });
    const falling = macmaStock(record({
      STOCK1: "14458", STOCK2: "14458", STOCK3: "14457", STOCK4: "14457", NEAR_FUTURE: "14457", FUTURE: "24457",
    }), WRITTEN_AT, null, checks);
    expect(falling?.arrivals).toEqual([{ date: null, quantity: 10_000 }]);
    expect(checks.counts).toEqual({ "stock totals lower than the one before": 1 });
  });

  it("leaves a record without a readable STOCK1 without stock, and keeps a rise whose week does not read undated", () => {
    const checks = new Checks();
    expect(macmaStock(record({ STOCK1: "" }), WRITTEN_AT, null, checks)).toBeNull();
    const stock = macmaStock(record({ STOCK1: "1", KW2: "x", STOCK2: "3", STOCK3: "3", STOCK4: "3", NEAR_FUTURE: "3", FUTURE: "3" }),
      WRITTEN_AT, null, checks);
    expect(stock?.arrivals).toEqual([{ date: null, quantity: 2 }]);
    expect(checks.counts).toEqual({ "stock records without STOCK1": 1, "unreadable stock weeks": 1, "arrivals without a week": 1 });
  });

  it("counts a blank total and takes the next rise from the last one it read", () => {
    const checks = new Checks();
    const stock = macmaStock(record({ STOCK1: "10", STOCK2: "", STOCK3: "50", STOCK4: "50", NEAR_FUTURE: "50", FUTURE: "50" }),
      WRITTEN_AT, null, checks);
    expect(stock?.arrivals).toEqual([{ date: "2026-12-21", quantity: 40 }]);
    expect(checks.counts).toEqual({ "blank stock totals": 1 });
  });
});
