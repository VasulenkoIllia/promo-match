import { describe, expect, it } from "vitest";
import { dayAfter, isDay, today } from "./days.js";

describe("the days of a document", () => {
  it("are counted over a month's end, today being Berlin's", () => {
    expect(dayAfter("2026-12-31", 14)).toBe("2027-01-14");
    expect([today(new Date("2026-12-31T22:59:00Z")), today(new Date("2026-12-31T23:00:00Z"))]).toEqual(["2026-12-31", "2027-01-01"]);
  });
  it("are days there are", () => {
    expect(["2027-02-28", "2028-02-29"].map(isDay)).toEqual([true, true]);
    for (const text of ["2027-02-29", "2027-02-30", "2027-13-01", "0000-00-00"]) expect([text, isDay(text)]).toEqual([text, false]);
  });
});
